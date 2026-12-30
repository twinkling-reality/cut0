// What somebody said about the happenings of a film, kept in the log: what happens in one, who is in it by how they
// look, which clips belong together, and what was taken back. Nothing here works anything out (happenings.mjs does).
import crypto from 'node:crypto';

export const HAPPENING_KINDS = Object.freeze({ owner: ['happening'], agent: ['happening'], daemon: ['happening'] });
export const HAPPENING_VIEWS = `
CREATE TABLE IF NOT EXISTS happening_acts (
  event INTEGER PRIMARY KEY,
  project TEXT NOT NULL,
  time TEXT NOT NULL,
  author TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  tool TEXT,
  act TEXT NOT NULL,
  happening TEXT,
  data TEXT NOT NULL,
  class TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS happening_acts_project ON happening_acts (project, event);
`;
export const HAPPENING_TABLES = ['happening_acts'];
export const ACTS = Object.freeze(['look', 'words', 'join', 'part', 'move', 'person', 'take_back']);

export function applyHappening(db, ev, p) {
  if (ev.kind !== 'happening' || !ev.project) return;
  const { act, happening = null, request, ...data } = p; void request;
  db.prepare('INSERT INTO main.happening_acts (event, project, time, author, actor_type, tool, act, happening, data, class) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(ev.id, ev.project, ev.time, ev.actor, ev.actor_type, ev.actor_tool ?? null, act, happening, JSON.stringify(data), ev.class);
}

export const happeningStore = ({ tx, append }) => ({
  addHappeningAct: (env, project, p, cls = 'D') => tx(() => append({ ...env, project, ref: p.happening ?? p.key ?? project, class: cls }, 'happening', p)),
});

// The name of a happening is made from the clip of it that came into cut0 first, so it stays what it is when clips
// are added, and an old name is found again by that clip.
export const idFrom = (project, asset) => `hp${crypto.hash('sha256', `${project}\n${asset}`, 'hex').slice(0, 10)}`;
export const HP = /^hp[0-9a-f]{10}$/;

const who = (row) => (row.actor_type === 'owner' ? 'person' : row.actor_type === 'daemon' ? 'local' : 'agent');
export const RANK = Object.freeze({ person: 3, agent: 2, local: 1 });
// Who wrote what is seen in a clip, by its `by`: a person or an agent looked at it, a model was shown stills of it.
export const lookedBy = (by) => by === 'agent' || by === 'person';
export const saidBy = ({ by, model = null }) => ({ person: 'the person', agent: 'an agent who looked', cloud: `${model ?? 'a cloud model'}, from stills` })[by] ?? 'the model on this Mac';

const folded = new WeakMap();
// All of it, act by act: { pins (id -> { id, clips, by, fixed }), at (clip -> id), now (an old id -> what it is now),
// said (id -> what was said of it, the newest last), people (key -> { key, looks, name, ... }) }.
export function saidOf(store, project) {
  const { db } = store;
  let by = folded.get(store); if (!by) folded.set(store, by = new Map());
  const head = db.prepare('SELECT MAX(event) m, COUNT(*) c FROM happening_acts WHERE project = ?').get(project);
  const key = `${head.m}/${head.c}`; const was = by.get(project); if (was?.key === key) return was.value;
  const rows = head.c ? db.prepare('SELECT * FROM happening_acts WHERE project = ? ORDER BY event').all(project) : [];
  const gone = new Set(rows.filter((r) => r.act === 'take_back').map((r) => JSON.parse(r.data).event));
  const pins = new Map(); const at = new Map(); const now = new Map(); const said = new Map(); const people = new Map();
  const put = (id, clips, row, fixed = false) => {
    const pin = pins.get(id) ?? { id, clips: new Set(), by: who(row), fixed: false }; pins.set(id, pin);
    if (fixed) { pin.fixed = true; pin.by = who(row); }
    for (const c of clips) { const from = at.get(c); if (from && from !== id) { pins.get(from).clips.delete(c); if (!pins.get(from).clips.size) pins.delete(from); } pin.clips.add(c); at.set(c, id); }
  };
  for (const r of rows) {
    const d = JSON.parse(r.data); const act = { event: r.event, by: who(r), author: r.author, tool: r.tool, time: r.time, class: r.class, ...d };
    if (r.act === 'look') { put(r.happening, d.clips.filter((c) => !pins.get(at.get(c))?.fixed), r); if (!gone.has(r.event)) said.set(r.happening, [...(said.get(r.happening) ?? []), act]); }
    if (r.act === 'words' && !gone.has(r.event)) { if (d.clips?.length) put(r.happening, d.clips.filter((c) => !at.has(c)), r); said.set(r.happening, [...(said.get(r.happening) ?? []), { ...act, part: true }]); }
    if (r.act === 'join') { put(r.happening, d.clips, r, true); for (const x of d.from) { now.set(x, r.happening); pins.delete(x); } }
    if (r.act === 'part') { put(r.happening, d.stay, r, true); put(d.to, d.clips, r, true); now.delete(d.to); }
    if (r.act === 'move') { put(d.to, d.with ?? [], r, true); put(d.to, d.clips, r, true); now.delete(d.to); if (r.happening && d.left?.length) put(r.happening, d.left, r, true); else if (r.happening) now.set(r.happening, d.to); }
    if (r.act === 'person' && !gone.has(r.event)) {
      const p = people.get(d.key) ?? { key: d.key, looks: null, name: null };
      if (d.looks && !(p.looks_by === 'person' && who(r) !== 'person')) Object.assign(p, { looks: d.looks, looks_by: who(r), looks_from: d.clips ?? null, looks_held: d.held ?? null });
      if (d.name !== undefined && !(p.name_by === 'person' && who(r) !== 'person')) Object.assign(p, { name: d.name, name_by: d.name === null ? null : who(r), name_class: r.class });
      if (d.same_as) p.same_as = d.same_as; if (d.same_as === null) delete p.same_as;
      people.set(d.key, p);
    }
  }
  const value = { pins, at, now, said, people }; by.set(project, { key, value }); return value;
}
// An old name, or one that was joined into another, as it is named now.
export const named = (state, id) => { for (let i = 0; i < 50 && state.now.has(id); i += 1) id = state.now.get(id); return id; };
// Two keys for one person are one, under the first of them.
export const personOf = (state, key) => { for (let i = 0; i < 20 && state.people.get(key)?.same_as; i += 1) key = state.people.get(key).same_as; return state.people.get(key) ?? null; };
