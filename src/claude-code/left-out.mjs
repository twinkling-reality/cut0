// What the owner had turned off or dropped, kept beside how far each chat was read (state.json, out).
// It is for one case: an older backup was put in the place of the database, so the chats are read
// again from their start, and the log does not say any more that a folder, the typed words of one or
// the full text of a session were off for a time, or that some typed words were dropped. What is read
// again then leaves out what was left out before. From the restore on the switches are the log's.
//
// Where there is no such list, as with data of a cut0 from before it, nothing says which typed words
// were off or dropped, and none is guessed at. Those a cut0 without the list was at, and those from a
// time the log has lost, stay out, whatever file they are found in, unless the database holds them
// (lost), or that cut0 had not read so far and its log was not set back (connector.mjs, past). Calls hold no typed words: they come back, without full text.
//
// Times and keys only, no words: { log, at, all, text, folders: [{ name, off, heard, lost }],
// sessions: [{ id, off, lost }], dropped: [key] }. log is the hash of the log's first event, so that
// the file of another log says nothing here. all, off, heard and lost are lists of { from, to }, to
// null while it is off. text is the time up to which nothing says whose full text was off.
import fs from 'node:fs';
import path from 'node:path';
import { whole } from '../read-marks.mjs';
import { droppedKeys } from './heard.mjs';

const listOf = (v) => (Array.isArray(v) ? v : []);
const spans = (v) => listOf(v).filter((g) => typeof g?.from === 'string' && (g.to === null || typeof g.to === 'string')).map(({ from, to }) => ({ from, to }));
const within = (list, time) => typeof time === 'string' && listOf(list).some((g) => time >= g.from && (g.to === null || time < g.to));
const logOf = (db) => db.prepare('SELECT hash FROM events ORDER BY id LIMIT 1').get()?.hash ?? null;

// Each time once, however often it is noted.
const once = (list) => [...new Map(list.map((g) => [`${g.from}|${g.to}`, g])).values()];

// Whether the typed words of a data folder's chats can be read again from a time on, once its log ends
// there: null when they can, or when no chat was read; else until when they stay out, '' for now.
export function wordsStayOut(dataDir, { log, time }) {
  let s;
  try { s = JSON.parse(fs.readFileSync(path.join(dataDir, 'claude-code', 'state.json'), 'utf8')); } catch { return null; }
  if (!s || typeof s !== 'object') return null;
  if (!whole(s) || s.out?.log !== log) return '';
  const to = [s.out, ...listOf(s.out.folders), ...listOf(s.out.sessions)].flatMap((x) => spans(x?.all ?? x?.lost)).map((g) => g.to).sort().at(-1);
  return to > time ? to : null;
}

// was: what the file says. at: null when the file is of this database, which then says itself what is
// off now; else the time until when what was off then counts as off. lost: the time the log has lost,
// or null. older: what a cut0 without the list was at, { until, folders, sessions }, or null.
export function leftOut(db, was, { at = null, lost = null, older = null } = {}) {
  const mine = was && typeof was === 'object' && was.log && was.log === logOf(db) ? was : null;
  const until = (v) => spans(v).map((g) => ({ from: g.from, to: g.to ?? at })).filter((g) => g.to !== null);
  const all = [...spans(mine?.all), ...(lost && (!mine || older) ? [{ from: lost.from, to: lost.to }] : [])];
  const text = [mine?.text, older?.until, lost && !mine ? lost.to : null].filter((t) => typeof t === 'string').sort().at(-1) ?? null;
  const past = {
    folders: new Map(listOf(mine?.folders).filter((f) => typeof f?.name === 'string').map((f) => [f.name, { off: until(f.off), heard: until(f.heard), lost: spans(f.lost) }])),
    sessions: new Map(listOf(mine?.sessions).filter((s) => typeof s?.id === 'string').map((s) => [s.id, { off: until(s.off), lost: spans(s.lost) }])),
    dropped: new Set(listOf(mine?.dropped).filter((k) => typeof k === 'string')),
  };
  for (const [map, names, none] of [[past.folders, older?.folders, { off: [], heard: [], lost: [] }], [past.sessions, older?.sessions, { off: [], lost: [] }]]) {
    for (const n of names ?? []) { const x = map.get(n) ?? none; map.set(n, { ...x, lost: [{ from: '', to: older.until }] }); }
  }
  return {
    mine: !!mine,
    off: (name, time) => within(past.folders.get(name)?.off, time),
    heardOff: (name, time) => within(past.folders.get(name)?.heard, time),
    textOff: (session, time) => within(past.sessions.get(session)?.off, time) || (text !== null && !(time >= text)),
    dropped: (key) => past.dropped.has(key),
    // Whether nothing says if words typed at this time were off or dropped.
    lost: (name, session, time) => within(all, time) || within(past.folders.get(name)?.lost, time) || within(past.sessions.get(session)?.lost, time),
    // What to keep of the switches as they are now, with what was carried here.
    note(switches) {
      const folders = new Map([...past.folders].map(([name, f]) => [name, { name, off: [...f.off], heard: [...f.heard], lost: f.lost }]));
      let words = past.dropped.size > 0;
      for (const [name, f] of switches.folders) {
        const x = folders.get(name) ?? { name, off: [], heard: [], lost: [] };
        x.off.push(...(f.gaps ?? []), ...(!f.on && f.off ? [{ from: f.off, to: null }] : []));
        x.heard.push(...(f.heard_gaps ?? []), ...(!f.heard && f.heard_off ? [{ from: f.heard_off, to: null }] : []));
        words ||= !!f.heard_since;
        folders.set(name, x);
      }
      const sessions = new Map([...past.sessions].map(([id, s]) => [id, { id, off: [...s.off], lost: s.lost }]));
      for (const [id, s] of switches.sessions) {
        if (s.full_text) continue;
        const x = sessions.get(id) ?? { id, off: [], lost: [] };
        sessions.set(id, { ...x, off: [...x.off, { from: s.since, to: null }] });
      }
      return {
        log: logOf(db), at: switches.last, all: once(all), text,
        folders: [...folders.values()].filter((f) => f.off.length || f.heard.length || f.lost.length).map((f) => ({ name: f.name, off: once(f.off), heard: once(f.heard), lost: f.lost })),
        sessions: [...sessions.values()].map((s) => ({ id: s.id, off: once(s.off), lost: s.lost })),
        dropped: [...new Set([...past.dropped, ...(words ? droppedKeys(db) : [])])],
      };
    },
  };
}
