// What the person has met of the techniques of editing, over all their films, so that nothing is explained to them twice
// and what they asked for before is known again. It is theirs: no agent reads it, it is no part of what a film says, and
// nothing in it is ever counted at them.
//
//   known(id)                       whether they need its sentence no more: they met it, or asked for it by name
//   named(id, project)              whether its name came up on the picture of this film: once is enough
//   compared(id)                    whether they played it with and without: then what it does was told
//   note(id, project, did, cut)     named: its name came up on the picture; met: its sentence stood before them;
//                                   compared: they played it with and without; used: it is in a cut they were sent.
//                                   The first time of each in a film is kept
//   line(id, project)               the one thing worth saying of the past, or null: where they asked for it, else in
//                                   which other film they met it, else which other film has it; only ever a film of
//                                   which a clip or a folder is still on this Mac
//
// What they asked for is not written down a second time: it is read from their own words, on the page or passed on from
// a chat, where these name it (technique-names.mjs).
import fs from 'node:fs';
import { techniquesNamed } from './technique-names.mjs';

const DID = Object.freeze(['named', 'met', 'compared', 'used']);
const MET = Object.freeze(['met', 'compared']);
// What the page says of them, and not cut0 itself.
export const SEEN = Object.freeze(['named', ...MET]);

export function createCraftMemory({ store }) {
  const { db } = store;
  db.exec(`CREATE TABLE IF NOT EXISTS technique_met (technique TEXT NOT NULL, project TEXT NOT NULL, did TEXT NOT NULL CHECK (did IN ('${DID.join("', '")}')), cut TEXT, time TEXT NOT NULL,
    PRIMARY KEY (technique, project, did))`);
  const put = db.prepare('INSERT OR IGNORE INTO technique_met (technique, project, did, cut, time) VALUES (?, ?, ?, ?, ?)');
  const has = db.prepare(`SELECT 1 FROM technique_met WHERE technique = ? AND did IN ('${MET.join("', '")}') LIMIT 1`);
  const came = db.prepare("SELECT 1 FROM technique_met WHERE technique = ? AND project = ? AND did = 'named'");
  const heard = db.prepare("SELECT 1 FROM technique_met WHERE technique = ? AND did = 'compared' LIMIT 1");
  const metIn = db.prepare(`SELECT m.project, p.title FROM technique_met m JOIN projects p ON p.id = m.project WHERE m.technique = ? AND m.did IN ('${MET.join("', '")}') AND m.project <> ? ORDER BY m.time DESC`);
  const usedIn = db.prepare("SELECT m.project, p.title FROM technique_met m JOIN projects p ON p.id = m.project WHERE m.technique = ? AND m.did = 'used' AND m.project <> ? ORDER BY m.time DESC");
  const title = db.prepare('SELECT title FROM projects WHERE id = ?');
  // A film they still have: its name says something to them.
  const clips = db.prepare('SELECT path FROM asset_paths WHERE project = ? AND reference = 0 ORDER BY event DESC LIMIT 50');
  const have = (project) => [...store.folders(project).map((x) => x.path), ...clips.all(project).map((x) => x.path)].some((file) => fs.existsSync(file));

  // Their words, read once: Map of a technique to the films it was asked for in, the last one last.
  const asked = new Map();
  let upTo = 0;
  const said = db.prepare(`SELECT event, project, json_extract(data, '$.text') AS text FROM precedents WHERE author IN ('owner', 'relayed') AND event > ?1
    UNION ALL SELECT a.event, a.project, a.text FROM agent_asks a JOIN events e ON e.id = a.event WHERE e.actor_type = 'owner' AND a.event > ?1 ORDER BY 1`);
  function read() {
    for (const s of said.all(upTo)) {
      upTo = Math.max(upTo, s.event);
      for (const { concept } of techniquesNamed(s.text ?? '', { store })) {
        const films = asked.get(concept) ?? asked.set(concept, new Set()).get(concept);
        films.delete(s.project);
        films.add(s.project);
      }
    }
    return asked;
  }

  return {
    known: (id) => !!has.get(id) || read().has(id),
    named: (id, project) => !!came.get(id, project),
    compared: (id) => !!heard.get(id),
    note(id, project, did, cut = null) { put.run(id, project, did, cut, new Date().toISOString()); },
    line(id, project) {
      const films = [...(read().get(id) ?? [])].filter((p) => p !== project && title.get(p) && have(p));
      if (films.length) return `You asked for this one in ${title.get(films.at(-1)).title}.`;
      if (read().get(id)?.has(project)) return 'You asked for this one.';
      const [met, used] = [metIn, usedIn].map((q) => q.all(id, project).find((x) => have(x.project)));
      return met ? `You saw this in ${met.title}.` : used ? `It is in ${used.title} too.` : null;
    },
  };
}
