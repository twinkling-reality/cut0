// new versions, version states, posts, or claims back to the asks they answer.
import { Refusal, isStr, singleLine } from './refusal.mjs';
import { roleKey } from './roles.mjs';

export const ASK_KINDS = Object.freeze({ owner: ['agent_ask'], agent: ['agent_ask_reply'] });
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

export function checkAskInput(input, store, project) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Refusal({ field: 'ask', fix: 'send { project, text, lane?, role?, scene?, branch?, class? }.' });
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
  return { text, lane, role, scene, branch: branch?.id ?? null, cls };
}

export function applyAgentAsks(db, ev, p) {
  if (ev.kind === 'agent_ask') {
    db.prepare(`INSERT OR REPLACE INTO agent_asks
      (id, event, time, project, lane, role, scene, branch, text, status, answered_by, answered_event, answered_time, answered_ref, answer_text, answered_model, class)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', NULL, NULL, NULL, NULL, NULL, NULL, ?)`)
      .run(ev.ref, ev.id, ev.time, ev.project, p.lane ?? null, p.role ?? null, p.scene ?? null, p.branch ?? null, p.text, ev.class);
    return true;
  }
  if (ev.kind === 'agent_ask_reply') {
    const ids = Array.isArray(p.asks) ? p.asks : (p.ask ? [p.ask] : []);
    const upd = db.prepare(`UPDATE agent_asks
      SET status = 'answered', answered_by = ?, answered_event = ?, answered_time = ?, answered_ref = ?, answer_text = ?, answered_model = ?
      WHERE id = ? AND project = ?`);
    const note = typeof p.note === 'string' && p.note.trim() ? singleLine(p.note, 500) : null;
    const model = typeof p.model === 'string' && p.model.trim() ? singleLine(p.model, 120) : null;
    for (const id of ids) {
      upd.run(ev.actor, ev.id, ev.time, p.ref ?? null, note, model, id, ev.project);
    }
    return true;
  }
  return false;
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
  class: r.class,
} : null);

export function askStore({ db, tx, append }) {
  const qById = db.prepare('SELECT * FROM agent_asks WHERE id = ?');
  return {
    getAsk: (id) => askRow(qById.get(id)),
    listAsks(project, { lane = null, role = null, scene = null, status = 'all', limit = 100 } = {}) {
      const where = ['project = ?'];
      const args = [project];
      if (lane) { where.push('lane = ?'); args.push(lane); }
      if (role) { where.push('role = ?'); args.push(roleKey(role) || role); }
      if (scene) { where.push('scene = ?'); args.push(scene); }
      if (status === 'open' || status === 'answered') { where.push('status = ?'); args.push(status); }
      const lim = Math.max(1, Math.min(500, Number.isInteger(limit) ? limit : 100));
      return db.prepare(`SELECT * FROM agent_asks WHERE ${where.join(' AND ')} ORDER BY event DESC LIMIT ?`)
        .all(...args, lim).map(askRow);
    },
    openAsksFor(project, { lane = null, role = null, scene = null, limit = 25 } = {}) {
      const clauses = [];
      const args = [project];
      if (lane) { clauses.push('lane = ?'); args.push(lane); }
      if (role) { clauses.push('(lane IS NULL AND role = ?)'); args.push(role); }
      if (scene) { clauses.push('(lane IS NULL AND role IS NULL AND scene = ?)'); args.push(scene); }
      clauses.push('(lane IS NULL AND role IS NULL AND scene IS NULL)');
      const lim = Math.max(1, Math.min(100, Number.isInteger(limit) ? limit : 25));
      return db.prepare(`SELECT * FROM agent_asks WHERE project = ? AND status = 'open' AND (${clauses.join(' OR ')}) ORDER BY event ASC LIMIT ?`)
        .all(...args, lim).map(askRow);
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
