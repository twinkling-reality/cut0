// Owner asks directed at agents connected to the film or at scene lanes, and agent replies linking
// new versions, version states, posts, or claims back to the asks they answer.
//
// An ask closes at its first answer; a later answer is kept beside it (answers). An ask for a shot
// back (shot_back, shot-back.mjs) is the exception: what an agent says is kept, and cut0 closes the
// ask itself when a version plays the shot again. The owner may take an open ask back.
import { Refusal, isStr, singleLine } from './refusal.mjs';
import { roleKey } from './roles.mjs';
import { scopeOf } from './scene-work.mjs';
import { undo } from './sqlite-safe.mjs';

export const ASK_KINDS = Object.freeze({ owner: ['agent_ask'], agent: ['agent_ask_reply'], daemon: ['agent_ask_reply'] });
// A lane counts as on a part while its token is live and it has called cut0 within this time.
const PRESENT_MS = 24 * 3600 * 1000;
const RUN_LANE = /^run-/;
export const ASK_VIEWS = `
CREATE TABLE IF NOT EXISTS agent_asks (
  id TEXT PRIMARY KEY,
  event INTEGER NOT NULL,
  time TEXT NOT NULL,
  project TEXT NOT NULL,
  lane TEXT,
  role TEXT,
  scene TEXT,
  branch TEXT,
  text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  answered_by TEXT,
  answered_event INTEGER,
  answered_time TEXT,
  answered_ref TEXT,
  answer_text TEXT,
  answered_model TEXT,
  shot_back TEXT,
  answers TEXT,
  class TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS agent_asks_proj ON agent_asks (project, status, event);
CREATE INDEX IF NOT EXISTS agent_asks_lane ON agent_asks (lane, status, event);
`;
export const ASK_TABLES = ['agent_asks'];

const ASK_ID = /^k\d{1,12}$/;
const TARGET_LANE = /^(?:claude-code:)?[a-z0-9][a-z0-9._-]{0,63}$/;
const TEXT_MAX = 4000;

export function checkTargetLane(value, field = 'lane') {
  if (typeof value !== 'string' || !TARGET_LANE.test(value) || value === 'owner' || value.startsWith('cut0')) {
    throw new Refusal({ field, fix: `${field} is a lane name (e.g. "chat-1" or "claude-code:a1b2c3d4").` });
  }
  return value;
}

export function checkAskIds(value, field = 'answers_asks', { askExists = null } = {}) {
  if (!Array.isArray(value) || !value.length || value.length > 50) {
    throw new Refusal({ field, fix: `${field} is a list of 1 to 50 ask ids (e.g. "k12").` });
  }
  const seen = new Set();
  const out = [];
  for (let i = 0; i < value.length; i++) {
    const id = value[i];
    if (typeof id !== 'string' || !ASK_ID.test(id)) {
      throw new Refusal({ field: `${field}[${i}]`, fix: `${field}[${i}] must be an ask id like "k12".` });
    }
    if (askExists && !askExists(id)) {
      throw new Refusal({ field: `${field}[${i}]`, fix: `no ask ${id} in this project.` }, 404);
    }
    if (!seen.has(id)) { seen.add(id); out.push(id); }
  }
  return out;
}

// Where an ask's version stood as it was asked: { s, version?, preview? }, seconds into what played, the
// version that did, and the preview it was seen in (its own movie may begin later than the version);
// undefined when the ask gives none.
export function checkAskAt(input, store, project) {
  if (input === undefined || input === null) return undefined;
  const fix = 'at is where the version stood as you asked: { "s": seconds into it, "version": "b12" (optional), "preview": the id of the preview that played (optional) }.';
  if (typeof input !== 'object' || Array.isArray(input) || typeof input.s !== 'number' || !Number.isFinite(input.s) || input.s < 0 || input.s > 86400) throw new Refusal({ field: 'at', fix });
  for (const k of Object.keys(input)) if (!['s', 'version', 'preview'].includes(k)) throw new Refusal({ field: `at.${k}`, fix });
  if (input.preview !== undefined && !(typeof input.preview === 'string' && /^[\w-]{1,80}$/.test(input.preview))) throw new Refusal({ field: 'at.preview', fix });
  const out = { s: Math.round(input.s * 1e6) / 1e6, ...(input.preview ? { preview: input.preview } : {}) };
  if (input.version === undefined || input.version === null) return out;
  const b = typeof input.version === 'string' && /^b\d+$/.test(input.version) ? store.getBranch(input.version) : null;
  if (!b || b.project !== project) throw new Refusal({ field: 'at.version', fix: `no version ${JSON.stringify(input.version)} in project ${project}.` }, 404);
  return { ...out, version: b.id };
}

export function checkAskInput(input, store, project) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Refusal({ field: 'ask', fix: 'send { project, text, lane?, role?, scene?, branch?, at?, class? }.' });
  }
  if (!isStr(input.text) || !input.text.trim() || input.text.length > TEXT_MAX) {
    throw new Refusal({ field: 'text', fix: `text is the owner's ask in plain words, 1 to ${TEXT_MAX} characters.` });
  }
  const text = input.text.trim();
  const lane = input.lane !== undefined && input.lane !== null ? checkTargetLane(input.lane, 'lane') : null;
  let role = null;
  if (input.role !== undefined && input.role !== null) {
    if (!isStr(input.role) || !roleKey(input.role)) {
      throw new Refusal({ field: 'role', fix: 'role is the role name or key to address.' });
    }
    role = roleKey(input.role);
  }
  let branch = null;
  const rawBranch = input.branch ?? input.version;
  if (rawBranch !== undefined && rawBranch !== null) {
    if (typeof rawBranch !== 'string' || !/^b\d+$/.test(rawBranch)) {
      throw new Refusal({ field: 'branch', fix: 'branch is a version id like "b12".' });
    }
    const br = store.getBranch(rawBranch);
    if (!br || br.project !== project) {
      throw new Refusal({ field: 'branch', fix: `no version ${JSON.stringify(rawBranch)} in project ${project}.` }, 404);
    }
    branch = br;
  }
  let scene = null;
  if (input.scene !== undefined && input.scene !== null) {
    const s = store.sceneFor(project, input.scene, 'scene');
    if (!s?.id) {
      throw new Refusal({ field: 'scene', fix: `no scene ${JSON.stringify(input.scene)} in project ${project}.` }, 404);
    }
    scene = s.id;
  } else if (branch?.scene && branch.scene !== 'film') {
    scene = branch.scene;
  } else if (lane) {
    const w = store.activeWorkOf?.(lane) ?? store.workOf?.(lane);
    if (w && w.project === project && w.scene) scene = w.scene;
  }
  const cls = input.class === undefined || input.class === null ? 'D' : input.class;
  if (cls !== 'D' && cls !== 'P') {
    throw new Refusal({ field: 'class', fix: 'class is "D" (shared with agents) or "P" (private until share.private is on).' });
  }
  // Said at one of the ways to tell the film, and at a happening in it (stories.mjs).
  for (const [k, is] of [['story', /^(?:sw\d{1,15}|cut-[\w.-]{1,80})$/], ['happening', /^hp[\w-]{1,40}$/]]) {
    if (input[k] !== undefined && input[k] !== null && !(typeof input[k] === 'string' && is.test(input[k]))) throw new Refusal({ field: k, fix: `${k} is the ${k} it was said at, by its id.` });
  }
  return { text, lane, role, scene, branch: branch?.id ?? null, at: checkAskAt(input.at, store, project), cls, ...(input.story ? { story: input.story } : {}), ...(input.happening ? { happening: input.happening } : {}) };
}

export function applyAgentAsks(db, ev, p) {
  if (ev.kind === 'agent_ask') {
    if (p.take_back) {
      db.prepare("UPDATE agent_asks SET status = 'taken_back' WHERE id = ? AND project = ? AND status = 'open'").run(p.take_back, ev.project);
      return true;
    }
    db.prepare(`INSERT OR REPLACE INTO agent_asks
      (id, event, time, project, lane, role, scene, branch, text, status, answered_by, answered_event, answered_time, answered_ref, answer_text, answered_model, shot_back, answers, class)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', NULL, NULL, NULL, NULL, NULL, NULL, ?, NULL, ?)`)
      .run(ev.ref, ev.id, ev.time, ev.project, p.lane ?? null, p.role ?? null, p.scene ?? null, p.branch ?? null, p.text, p.shot_back ? JSON.stringify(p.shot_back) : null, ev.class);
    return true;
  }
  if (ev.kind === 'agent_ask_reply') {
    const ids = Array.isArray(p.asks) ? p.asks : (p.ask ? [p.ask] : []);
    const note = typeof p.note === 'string' && p.note.trim() ? singleLine(p.note, 500) : null;
    const model = typeof p.model === 'string' && p.model.trim() ? singleLine(p.model, 120) : null;
    // cut0 found the shot in a version: the answer is that version's, by the lane that made it.
    const found = ev.actor_type === 'daemon';
    const by = found ? p.by ?? null : ev.actor;
    const one = db.prepare('SELECT status, shot_back, answers FROM agent_asks WHERE id = ? AND project = ?');
    const keep = db.prepare('UPDATE agent_asks SET answers = ? WHERE id = ?');
    const close = db.prepare(`UPDATE agent_asks
      SET status = 'answered', answered_by = ?, answered_event = ?, answered_time = ?, answered_ref = ?, answer_text = ?, answered_model = ?
      WHERE id = ?`);
    for (const id of ids) {
      const row = one.get(id, ev.project);
      if (!row) continue;
      keep.run(JSON.stringify([...(row.answers ? JSON.parse(row.answers) : []), { by, event: ev.id, time: ev.time, ref: p.ref ?? null, text: note, model, ...(found ? { found_by_cut0: true } : {}) }]), id);
      if (row.status === 'open' && (found || !row.shot_back)) close.run(by, ev.id, ev.time, p.ref ?? null, note, model, id);
    }
    return true;
  }
  return false;
}
// The asks of a log an older cut0 kept without every answer, read again from the log alone.
export function refillAsks(db) {
  const rows = db.prepare("SELECT * FROM events WHERE kind IN ('agent_ask', 'agent_ask_reply') ORDER BY id").all();
  db.exec('BEGIN');
  try {
    db.exec('DROP TABLE agent_asks');
    db.exec(ASK_VIEWS);
    for (const ev of rows) applyAgentAsks(db, ev, JSON.parse(ev.payload));
    db.exec('COMMIT');
  } catch (e) { undo(db); throw e; }
}

const askRow = (r) => (r ? {
  id: r.id,
  event: r.event,
  time: r.time,
  project: r.project,
  lane: r.lane,
  role: r.role,
  scene: r.scene,
  branch: r.branch,
  text: r.text,
  status: r.status,
  answered_by: r.answered_by,
  answered_event: r.answered_event,
  answered_time: r.answered_time,
  answered_ref: r.answered_ref,
  answer_text: r.answer_text,
  model: r.answered_model ?? null,
  ...(r.shot_back ? { shot_back: JSON.parse(r.shot_back) } : {}),
  answers: r.answers ? JSON.parse(r.answers) : [],
  class: r.class,
} : null);

export function askStore({ db, tx, append }) {
  const qById = db.prepare('SELECT * FROM agent_asks WHERE id = ?');
  const qOpen = db.prepare("SELECT * FROM agent_asks WHERE project = ? AND status = 'open' ORDER BY event");
  const qLast = db.prepare('SELECT time FROM calls WHERE lane = ? ORDER BY id DESC LIMIT 1');

  // The lanes at work in a project now: { live: lanes that can still read, on: the parts each is on }.
  // A lane on a part is on the parts inside it too. A run answers what it was started for, so it
  // is on no part here.
  function lanesNow(store, project) {
    const now = Date.now();
    const live = new Set();
    const on = new Set();
    for (const t of store.tokens()) {
      if (t.revoked || (t.expires && now >= Date.parse(t.expires)) || live.has(t.lane)) continue;
      const last = [t.time, qLast.get(t.lane)?.time].filter(Boolean).sort().at(-1);
      if (!last || now - Date.parse(last) > PRESENT_MS) continue;
      live.add(t.lane);
      if (!RUN_LANE.test(t.lane)) for (const s of partsOf(store, project, t.lane)) on.add(s);
    }
    return { live, on };
  }
  // The parts a lane is on now: the part it said last it is working on, else its work, with the parts
  // inside.
  function partsOf(store, project, lane) {
    const w = lane ? store.activeWorkOf(lane) : null;
    if (!w || w.project !== project) return new Set();
    return w.scene ? store.scenesUnder(project, w.scene) : scopeOf(store, lane)?.scenes ?? new Set();
  }
  return {
    askPartsOf(project, lane) { return partsOf(this, project, lane); },
    openShotAsks: (project) => qOpen.all(project).filter((r) => r.shot_back).map(askRow),
    // cut0's own note that a version plays a shot the owner asked back: it closes the ask.
    shotFound(env, project, ask, { ref, by = null, note }) {
      return append({ ...env, project, ref: ask, class: 'D' }, 'agent_ask_reply', { asks: [ask], ref, by, note });
    },
    getAsk: (id) => askRow(qById.get(id)),
    listAsks(project, { lane = null, role = null, scene = null, status = 'all', limit = 100 } = {}) {
      const where = ['project = ?'];
      const args = [project];
      if (lane) { where.push('lane = ?'); args.push(lane); }
      if (role) { where.push('role = ?'); args.push(roleKey(role) || role); }
      if (scene) { where.push('scene = ?'); args.push(scene); }
      if (status === 'open' || status === 'answered' || status === 'taken_back') { where.push('status = ?'); args.push(status); } else where.push("status <> 'taken_back'");
      const lim = Math.max(1, Math.min(500, Number.isInteger(limit) ? limit : 100));
      return db.prepare(`SELECT * FROM agent_asks WHERE ${where.join(' AND ')} ORDER BY event DESC LIMIT ?`)
        .all(...args, lim).map(askRow);
    },
    // The open asks a lane should answer: those sent to it or its role, those on the parts it is on or
    // reads for (scene), those on no part, and those on a part nobody is on now, so a question of the
    // owner's always reaches someone. A shot asked back from a lane that has gone is anyone's. A run,
    // started for one job, is not given what is open to anyone. Each says who it is for: you, your
    // role, your part, the film (it names no part) or anyone.
    openAsksFor(project, { lane = null, role = null, scene = null, limit = 25 } = {}) {
      const rows = qOpen.all(project);
      if (!rows.length) return [];
      const mine = lane ? partsOf(this, project, lane) : new Set();
      let now = null;
      const lanes = () => (now ??= lanesNow(this, project));
      const run = RUN_LANE.test(lane ?? '');
      const whose = (r) => {
        if (r.lane && r.lane === lane) return 'you';
        if (r.lane && !(r.shot_back && !run && !lanes().live.has(r.lane))) return null;
        if (r.role) return r.role === role ? 'your role' : null;
        if (!r.scene) return 'the film';
        if (r.scene === scene || mine.has(r.scene)) return 'your part';
        return !run && !lanes().on.has(r.scene) ? 'anyone' : null;
      };
      const RANK = ['you', 'your role', 'your part', 'the film', 'anyone'];
      return rows.map((r) => ({ r, for: whose(r) })).filter((x) => x.for).sort((a, b) => RANK.indexOf(a.for) - RANK.indexOf(b.for) || a.r.event - b.r.event)
        .slice(0, Math.max(1, Math.min(100, Number.isInteger(limit) ? limit : 25))).map((x) => ({ ...askRow(x.r), for: x.for }));
    },
    answerAsks(env, project, asks, { ref = null, note = null, model = null } = {}) {
      const ids = checkAskIds(asks, 'answers_asks', {
        askExists: (id) => !!db.prepare('SELECT 1 FROM agent_asks WHERE id = ? AND project = ?').get(id, project),
      });
      const cleanModel = typeof model === 'string' && model.trim() ? singleLine(model, 120) : null;
      return tx(() => append({ ...env, project, ref: ids[0], class: 'D' }, 'agent_ask_reply', {
        asks: ids, ...(ref ? { ref } : {}), ...(note ? { note: singleLine(note, 500) } : {}), ...(cleanModel ? { model: cleanModel } : {}),
      }));
    },
  };
}
