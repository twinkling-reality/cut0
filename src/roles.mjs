// Agent identities: who did the work, by the role an agent is given when it joins. A role is keyed
// by its name as given: the role named at mint (by default the lane's name), the role a run is
// started with, or a Claude Code subagent's type (else its description). cut0 keeps no list of
// roles; every role is one an agent or its coordinator named.
//
// The first time a name is seen, cut0 gives it a mark: a shape and a colour, kept as indices into
// fixed sets (the board picks the shapes and hues). The colour is one no active role has while one
// is free, and the shape one no active role of that colour has. Names that differ only in case,
// spaces or punctuation are the same role. A role keeps its mark for good.
//
// Each join is recorded: the lane, where it came from, its team (one request or session, whose
// title is its goal) and the title of its work. A role's history is its joins and what its lanes
// did while they had it, from the activity log: the records they changed and the precedents pushed
// to them. The brief lists the known roles with their recent titles, so a coordinator can give a
// known role again rather than a new name for the same job, and tells a lane what its role did
// before. The owner can merge one role into another: the merge is its own record, and both
// histories stay.
import crypto from 'node:crypto';
import { heard, hears, hearsOfWork } from './own-film.mjs';
import { Refusal, singleLine } from './refusal.mjs';
import { saidOfAChat } from './board/chat-words.js';
import { lineFor } from './activity-lines.mjs';
import { pendingPushedForDb } from './activity.mjs';

export const MARKS = Object.freeze({ shapes: 8, colours: 6 });
export const ROLE_KINDS = Object.freeze({ owner: ['role_merge'], daemon: ['role', 'role_join'] });
export const ROLE_SOURCES = ['mint', 'run', 'claude-code'];
export const NAME_MAX = 60;
export const TITLE_MAX = 120;
// A role seen this recently is active when a new role gets its mark.
export const MARK_ACTIVE_MS = 2 * 3600 * 1000;
// A role whose lanes called this recently is active on the roster.
const STATE_ACTIVE_MS = 10 * 60 * 1000;
const LATER = '9';
const MERGE_DEPTH = 50;
// Records a lane changes by joining or minting: not part of the work it did.
const OWN_KINDS = ['token', 'revoke', 'role', 'role_join'];

export const ROLE_VIEWS = `
CREATE TABLE IF NOT EXISTS roles (key TEXT PRIMARY KEY, name TEXT NOT NULL, event INTEGER NOT NULL, time TEXT NOT NULL, shape INTEGER NOT NULL,
  colour INTEGER NOT NULL, project TEXT, class TEXT NOT NULL, merged_into TEXT, merge_event INTEGER);
CREATE TABLE IF NOT EXISTS role_joins (event INTEGER PRIMARY KEY, time TEXT NOT NULL, at TEXT NOT NULL, role TEXT NOT NULL, name TEXT NOT NULL,
  lane TEXT NOT NULL, source TEXT NOT NULL, by TEXT, agent TEXT, team TEXT, team_title TEXT, title TEXT, project TEXT, class TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS role_joins_role ON role_joins (role, event);
CREATE INDEX IF NOT EXISTS role_joins_lane ON role_joins (lane, event);
CREATE TABLE IF NOT EXISTS role_merges (event INTEGER PRIMARY KEY, time TEXT NOT NULL, from_role TEXT NOT NULL, into_role TEXT NOT NULL,
  applied INTEGER NOT NULL, note TEXT);
`;
export const ROLE_TABLES = ['roles', 'role_joins', 'role_merges'];

// The name as shown: one line, no control characters, at most NAME_MAX characters.
const cleanText = (s, max) => singleLine(s, max);
// The key of a name: lowercase letters and digits, any other run of characters one dash.
export function roleKey(name) {
  return cleanText(name, NAME_MAX).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
}

// Names no agent joins as: the person's, and the lead's.
const RESERVED = { owner: '"owner" is the person, not an agent\'s role.', you: '"you" is how the board names the owner, not an agent\'s role.', lead: '"lead" is the lead\'s own lane, not another agent\'s role.' };
// The characters that look like a letter of a reserved name, or of a pair that looks like one (c
// and v, for cl and vv), by that letter: each character left after compatibility forms are folded
// (NFKC) and other than the letter in either case whose confusable skeleton (Unicode Technical
// Standard #39, as ICU computes it) is that letter.
const LOOKS = new Map(Object.entries({
  a: '\u{251}\u{391}\u{3B1}\u{410}\u{430}\u{13AA}\u{15C5}\u{237A}\u{A4EE}\u{102A0}\u{16F40}',
  c: '\u{421}\u{441}\u{1004}\u{105A}\u{13DF}\u{1D04}\u{2CA4}\u{2CA5}\u{A4DA}\u{ABAF}\u{102A2}\u{10302}\u{10415}\u{1043D}\u{1051C}\u{118E9}\u{118F2}\u{1F74C}',
  d: '\u{501}\u{13A0}\u{13E7}\u{146F}\u{15DE}\u{15EA}\u{A4D2}\u{A4D3}',
  e: '\u{395}\u{415}\u{435}\u{4BD}\u{13AC}\u{212E}\u{22FF}\u{2D39}\u{A4F0}\u{AB32}\u{10286}\u{118A6}\u{118AE}',
  l: '\u{31}\u{49}\u{7C}\u{196}\u{1C0}\u{399}\u{406}\u{4C0}\u{4CF}\u{5C0}\u{5D5}\u{5DF}\u{627}\u{661}\u{6F1}\u{7CA}\u{13DE}\u{14AA}\u{16C1}\u{2223}\u{23FD}\u{2C92}'
    + '\u{2CD0}\u{2D4F}\u{A4E1}\u{A4F2}\u{1028A}\u{10309}\u{10320}\u{1041B}\u{10526}\u{118A3}\u{118B2}\u{11DDA}\u{11DE1}\u{16EAA}\u{16F16}\u{16F28}\u{1D22A}\u{1E8C7}',
  n: '\u{39D}\u{578}\u{57C}\u{2C9A}\u{A4E0}\u{10513}',
  o: '\u{30}\u{39F}\u{3BF}\u{3C3}\u{3ED}\u{41E}\u{43E}\u{555}\u{585}\u{5E1}\u{647}\u{665}\u{6BE}\u{6C1}\u{6D5}\u{6F5}\u{7C0}\u{966}\u{9E6}\u{A66}\u{AE6}\u{B20}'
    + '\u{B66}\u{BE6}\u{C02}\u{C66}\u{C82}\u{CE6}\u{D02}\u{D20}\u{D66}\u{D82}\u{E50}\u{ED0}\u{101D}\u{1040}\u{10FF}\u{12D0}\u{17E0}\u{1D0F}\u{1D11}\u{2C9E}\u{2C9F}\u{2D54}'
    + '\u{3007}\u{A4F3}\u{AB3D}\u{10292}\u{102AB}\u{10404}\u{1042C}\u{104C2}\u{104EA}\u{10516}\u{114D0}\u{118B5}\u{118C8}\u{118D7}\u{118E0}\u{11DE0}',
  r: '\u{1A6}\u{433}\u{13A1}\u{13D2}\u{1587}\u{1D26}\u{2C85}\u{A4E3}\u{AB47}\u{AB48}\u{AB81}\u{104B4}\u{16F35}\u{1D216}',
  v: '\u{3BD}\u{474}\u{475}\u{5D8}\u{667}\u{6F7}\u{13D9}\u{142F}\u{1D20}\u{2228}\u{22C1}\u{2D38}\u{A4E6}\u{A6DF}\u{ABA9}\u{1051D}\u{11706}\u{118A0}\u{118C0}\u{16F08}\u{1D20D}',
  // The letters of "you" (the board's word for the owner), by the same rule.
  y: '\u{263}\u{28F}\u{3B3}\u{3A5}\u{3D2}\u{423}\u{443}\u{4AE}\u{4AF}\u{10E7}\u{13A9}\u{13BD}\u{1D8C}\u{1EFF}\u{213D}\u{A4EC}\u{AB5A}\u{118A4}\u{16F43}',
  u: '\u{28B}\u{3C5}\u{57D}\u{1200}\u{144C}\u{1D1C}\u{222A}\u{22C3}\u{A4F4}\u{A79E}\u{AB4E}\u{AB52}\u{104CE}\u{118D8}\u{1F74B}',
  w: '\u{26F}\u{448}\u{461}\u{51C}\u{51D}\u{561}\u{13B3}\u{13D4}\u{1D21}\u{2CBD}\u{A4EA}\u{AB83}\u{1170A}\u{1170E}\u{1170F}\u{118E6}\u{118EF}',
}).flatMap(([letter, chars]) => [...chars].map((c) => [c, letter])));
// The reserved name a name looks like, or null: its key once characters that show nothing are
// dropped, each lookalike is its letter, and each pair of letters that looks like one is that one.
function reservedOf(name) {
  const key = roleKey([...cleanText(name, NAME_MAX).replace(/\p{Default_Ignorable_Code_Point}/gu, '')].map((c) => LOOKS.get(c) ?? c).join('')).replace(/cl/g, 'd').replace(/vv/g, 'w');
  return Object.hasOwn(RESERVED, key) ? key : null;
}
// Whether a work is one of a film's: one in no film may be, and with no film asked for every one is.
const ofFilm = (work, film) => !film || !work.project || work.project === film;

// A role name given at mint or run start.
export function checkRole(name, field = 'role') {
  const fix = `${field} is the job in plain words, up to ${NAME_MAX} characters, e.g. "Sound" or "Picks". When the job is a known role's (brief lists them), give that name.`;
  if (typeof name !== 'string' || !roleKey(name) || name.trim().length > NAME_MAX) throw new Refusal({ field, fix });
  if (reservedOf(name)) throw new Refusal({ field, fix: `${RESERVED[reservedOf(name)]} ${fix}` }, 403);
  return cleanText(name, NAME_MAX);
}
// Whether a text shows anything: a letter, digit or mark that is not one Unicode gives no picture to.
const shows = (text) => /[^\p{Default_Ignorable_Code_Point}\p{C}\p{Z}\p{M}\u{2800}]/u.test(text);
// The name of a chat is never what the screen says about one (board/chat-words.js), nor a lookalike.
export function checkNotSaid(text, field = 'title') {
  const same = [...text].filter((c) => !/\p{Default_Ignorable_Code_Point}/u.test(c)).map((c) => LOOKS.get(c) ?? c).join('');
  if (saidOfAChat(text) || saidOfAChat(same)) throw new Refusal({ field, fix: `that is what cut0 says about a chat, not a ${field}: give the work in a few plain words, e.g. "Trim the beach day to 90 seconds".` });
  return text;
}
// The title of a piece of work, or a team's goal, given at mint.
export function checkTitle(text, field = 'title') {
  if (text === undefined || text === null) return null;
  if (typeof text !== 'string' || !shows(cleanText(text, TITLE_MAX)) || text.trim().length > TITLE_MAX) {
    throw new Refusal({ field, fix: `${field} is a few plain words, up to ${TITLE_MAX} characters, e.g. "Trim the beach day to 90 seconds".` });
  }
  return cleanText(text, TITLE_MAX);
}

// A mark for a new role: the colour fewest active roles have (then fewest of all roles), and the
// shape fewest active roles of that colour have (then fewest active roles, then fewest of all).
// A tie goes to the first from a start the name picks, so names spread over the sets.
export function markFor(key, active = [], all = []) {
  const h = crypto.createHash('sha256').update(String(key)).digest();
  const n = (list, f) => list.filter(f).length;
  const less = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false; };
  const pick = (size, start, score) => {
    let best = null;
    for (let i = 0; i < size; i++) {
      const x = (start + i) % size;
      const s = score(x);
      if (!best || less(s, best.s)) best = { x, s };
    }
    return best.x;
  };
  const colour = pick(MARKS.colours, h.readUInt16BE(0) % MARKS.colours, (c) => [n(active, (m) => m.colour === c), n(all, (m) => m.colour === c)]);
  const shape = pick(MARKS.shapes, h.readUInt16BE(2) % MARKS.shapes, (s) => [
    n(active, (m) => m.colour === colour && m.shape === s), n(active, (m) => m.shape === s),
    n(all, (m) => m.colour === colour && m.shape === s), n(all, (m) => m.shape === s),
  ]);
  return { shape, colour };
}

// The role a key ends at, following merges.
function resolveKey(db, key) {
  let k = key;
  for (let i = 0; i < MERGE_DEPTH; i++) {
    const r = db.prepare('SELECT merged_into FROM roles WHERE key = ?').get(k);
    if (!r?.merged_into) return k;
    k = r.merged_into;
  }
  return k;
}
// Whether one role can be merged into another now: both known, the first not merged yet, and no loop.
function mergeProblem(db, from, into) {
  const a = db.prepare('SELECT * FROM roles WHERE key = ?').get(from);
  const b = db.prepare('SELECT * FROM roles WHERE key = ?').get(into);
  if (!a) return { field: 'from', fix: `no role ${JSON.stringify(from)}.`, status: 404 };
  if (!b) return { field: 'into', fix: `no role ${JSON.stringify(into)}.`, status: 404 };
  if (from === into) return { field: 'into', fix: 'into is another role than from.' };
  if (a.merged_into) return { field: 'from', fix: `${a.name} is merged into ${resolveKey(db, from)} already.`, status: 409 };
  if (resolveKey(db, into) === from) return { field: 'into', fix: `${b.name} is merged into ${a.name}: merge the other way.`, status: 409 };
  return null;
}

// ---------- the views, from events ----------

export function applyRoles(db, ev, p) {
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  switch (ev.kind) {
    case 'role':
      run('INSERT OR IGNORE INTO roles (key, name, event, time, shape, colour, project, class) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        p.key, p.name, ev.id, ev.time, p.shape, p.colour, ev.project, ev.class);
      return true;
    case 'role_join':
      run(`INSERT INTO role_joins (event, time, at, role, name, lane, source, by, agent, team, team_title, title, project, class)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, ev.id, ev.time, p.at ?? ev.time, p.role, p.name, p.lane, p.source, p.by ?? null,
      p.agent ?? null, p.team?.id ?? null, p.team?.title ?? null, p.title ?? null, ev.project, ev.class);
      return true;
    case 'role_merge': {
      // A merge that cannot apply any more (the role was merged meanwhile) stays a record and changes nothing.
      const ok = !mergeProblem(db, p.from, p.into);
      if (ok) run('UPDATE roles SET merged_into = ?, merge_event = ? WHERE key = ?', p.into, ev.id, p.from);
      run('INSERT INTO role_merges (event, time, from_role, into_role, applied, note) VALUES (?, ?, ?, ?, ?, ?)', ev.id, ev.time, p.from, p.into, ok ? 1 : 0, p.note ?? null);
      return true;
    }
    default:
      return false;
  }
}

// ---------- the store's part ----------

// daemon: the actor that writes joins. running(): the calls in flight, by lane (the activity log's).
const pendingIndexCache = new WeakMap();
function pendingIndexOf(ids) {
  let m = pendingIndexCache.get(ids);
  if (!m) {
    m = new Map();
    for (let i = 0; i < ids.length; i++) m.set(ids[i], i);
    pendingIndexCache.set(ids, m);
  }
  return m;
}

export function roleStore({ db, tx, append, daemon, running = () => [], now = () => Date.now() }) {
  const qRoleRow = db.prepare('SELECT * FROM roles WHERE key = ?');
  const qMergedInto = db.prepare('SELECT key FROM roles WHERE merged_into = ? ORDER BY event');
  const qLaneRole = db.prepare('SELECT role FROM role_joins WHERE lane = ? ORDER BY event DESC LIMIT 1');
  const qLaneJoinLast = db.prepare('SELECT * FROM role_joins WHERE lane = ? ORDER BY event DESC LIMIT 1');
  const qTeamTitle = db.prepare('SELECT team_title FROM role_joins WHERE team = ? AND team_title IS NOT NULL ORDER BY event LIMIT 1');
  const qLaneWork = db.prepare('SELECT event, project, scene, thread, run, by, time FROM scene_work WHERE lane = ? ORDER BY event DESC LIMIT 1');
  const qLaneReported = db.prepare("SELECT event, time, data FROM checkpoints WHERE lane = ? AND json_type(data, '$.scene') IS NOT NULL ORDER BY event DESC LIMIT 1");
  const qLiveScene = db.prepare("SELECT name FROM scenes WHERE project = ? AND id = ? AND status = 'live' AND ended IS NULL");
  const qRolesOpen = db.prepare('SELECT * FROM roles WHERE merged_into IS NULL ORDER BY event');
  const qCurrentLanes = db.prepare('SELECT lane, role, max(event) AS event FROM role_joins GROUP BY lane');
  const qLastCalls = db.prepare('SELECT c.* FROM calls c JOIN (SELECT lane, max(id) AS id FROM calls WHERE lane IN (SELECT lane FROM role_joins) GROUP BY lane) m ON c.id = m.id');
  const qPushedByCall = db.prepare("SELECT record FROM call_records WHERE call = ? AND change = 'pushed' ORDER BY rowid LIMIT ?");
  const qPushedByRec = db.prepare("SELECT call FROM call_records WHERE record = ? AND change = 'pushed'");
  const get = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const json = (s) => (s === null || s === undefined ? null : JSON.parse(s));
  const roleRow = (key) => (typeof key === 'string' && key ? qRoleRow.get(key) ?? null : null);
  const resolve = (key) => resolveKey(db, key);
  const mark = (r) => ({ shape: r.shape, colour: r.colour });
  // It is picked by what the roles of all films have, so one that hears of some films alone is not told it.
  const drawnAs = (r) => (heard() ? {} : { mark: mark(r) });
  const brief = (r) => (r ? { role: r.key, name: r.name, ...drawnAs(r) } : null);
  const laneRole = (lane) => qLaneRole.get(lane)?.role ?? null;
  // Every role merged into this one, itself first.
  function groupOf(key) {
    const out = [key];
    for (let i = 0; i < out.length && out.length < 1000; i++) for (const r of qMergedInto.all(out[i])) out.push(r.key);
    return out;
  }
  const marks = (sql, ...a) => all(sql, ...a).map(mark);
  function activeMarks(t) {
    const since = new Date(t - MARK_ACTIVE_MS).toISOString();
    const keys = new Set();
    const add = (k) => { if (k) keys.add(resolve(k)); };
    for (const r of all('SELECT DISTINCT lane FROM calls WHERE time >= ?', since)) add(laneRole(r.lane));
    for (const r of all('SELECT DISTINCT role FROM role_joins WHERE at >= ?', since)) add(r.role);
    for (const r of running()) add(laneRole(r.lane));
    return [...keys].map(roleRow).filter(Boolean).map(mark);
  }
  const teamTitle = (team) => (team ? qTeamTitle.get(team)?.team_title ?? null : null);
  const workOfLanePart = (lane) => {
    if (typeof lane !== 'string' || !lane) return null;
    try {
      const w = qLaneWork.get(lane);
      const hasAssigned = !!(w && (w.scene || w.thread));
      let rep = null;
      const cp = qLaneReported.get(lane);
      if (cp) {
        try {
          const d = JSON.parse(cp.data);
          if (typeof d?.scene === 'string' && typeof d?.project === 'string') {
            const sc = qLiveScene.get(d.project, d.scene);
            if (sc) rep = { event: cp.event, time: cp.time, project: d.project, scene: d.scene, scene_name: sc.name ?? null };
          }
        } catch { /* ignore malformed checkpoint */ }
      }
      if (rep && (!hasAssigned || (w.project === rep.project && rep.event > w.event))) {
        return {
          project: rep.project,
          scene: rep.scene,
          ...(rep.scene_name ? { scene_name: rep.scene_name } : {}),
          thread: hasAssigned ? (w.thread ?? null) : null,
          run: hasAssigned ? (w.run ?? null) : null,
          by: 'agent',
          reported: true,
          time: rep.time,
        };
      }
      if (!hasAssigned) return null;
      const sc = w.scene ? qLiveScene.get(w.project, w.scene) : null;
      return {
        project: w.project,
        scene: w.scene ?? null,
        ...(sc?.name ? { scene_name: sc.name } : {}),
        thread: w.thread ?? null,
        run: w.run ?? null,
        by: w.by ?? null,
        time: w.time,
      };
    } catch {
      return null;
    }
  };
  const workOut = (j) => {
    const partWork = workOfLanePart(j.lane);
    return {
      event: j.event, time: j.at, role: j.role, name: j.name, lane: j.lane, source: j.source, ...(j.by ? { by: j.by } : {}), ...(j.agent ? { agent: j.agent } : {}),
      team: j.team ? { id: j.team, title: j.team_title ?? teamTitle(j.team) } : null, title: j.title, project: j.project, class: j.class,
      ...(partWork ? { work: partWork } : {}),
    };
  };
  const lineOf = (c) => json(c.result)?.line ?? lineFor(c.tool, json(c.args) ?? {}, { status: c.status });

  // One agent joining with a role: the role is made, with its mark, the first time its name is
  // seen. A join that says nothing new for the lane (same role, title and team) is not recorded
  // again. Returns the role, whether it is new, and for a new one the other roles known (class D names).
  function joinRole({ role, lane, source, by = null, agent = null, team = null, title = null, project = null, cls = 'D', nameCls = 'D', at = null }) {
    const name = cleanText(role, NAME_MAX);
    const key = roleKey(name);
    if (!key) throw new Refusal({ field: 'role', fix: 'role is the job in plain words, e.g. "Sound".' });
    if (reservedOf(name)) throw new Refusal({ field: 'role', fix: RESERVED[reservedOf(name)] }, 403);
    if (typeof lane !== 'string' || !lane) throw new Error('a join needs its lane');
    if (!ROLE_SOURCES.includes(source)) throw new Error(`a join comes from ${ROLE_SOURCES.join(', ')}`);
    const t = now();
    const when = typeof at === 'string' && Number.isFinite(Date.parse(at)) ? new Date(Date.parse(at)).toISOString() : new Date(t).toISOString();
    const work = cleanText(title, TITLE_MAX) || null;
    const teamOut = team?.id ? { id: String(team.id).slice(0, 120), title: cleanText(team.title, TITLE_MAX) || null } : null;
    return tx(() => {
      let row = roleRow(key);
      const isNew = !row;
      if (isNew) {
        append({ ...daemon, project, ref: key, class: nameCls === 'P' ? 'P' : 'D' }, 'role', { key, name, ...markFor(key, activeMarks(t), marks('SELECT shape, colour FROM roles WHERE merged_into IS NULL')) });
        row = roleRow(key);
      }
      const last = get('SELECT * FROM role_joins WHERE lane = ? ORDER BY event DESC LIMIT 1', lane);
      const same = last && last.role === key && (last.title ?? null) === work && (last.team ?? null) === (teamOut?.id ?? null) && (last.project ?? null) === project
        && (source !== 'mint' || last.source === 'mint');
      if (!same) {
        append({ ...daemon, project, ref: key, class: cls === 'P' ? 'P' : 'D' }, 'role_join', {
          role: key, name, lane, source, ...(by ? { by } : {}), ...(agent ? { agent: String(agent).slice(0, 128) } : {}), team: teamOut, title: work, at: when,
        });
      }
      const canon = roleRow(resolve(key));
      return {
        role: { ...brief(row), ...(canon.key !== key ? { merged_into: brief(canon) } : {}) }, new: isNew, joined: !same,
        ...(isNew ? { known: all("SELECT name FROM roles WHERE merged_into IS NULL AND class = 'D' AND key <> ? ORDER BY event DESC LIMIT 30", key).map((r) => r.name) } : {}),
      };
    });
  }

  // Every role that is not merged into another, with its mark, the names merged into it, its
  // newest title and team, its state (running a call now, active in the last ten minutes, or idle),
  // what it is doing, when it was last seen and its recent titles. Newest first, running first.
  // film: for that film's brief. A job is known in every film; a chat of another film, and what any
  // chat there works on, are named in that film's brief alone.
  function roleRoster({ film = null, lane: caller = null } = {}) {
    const t = now();
    const here = (j) => ofFilm(j, film);
    // A call that names no film is one of the film its lane was last put on.
    const heardCall = (c) => hearsOfWork(c.project ?? (heard() ? qLaneJoinLast.get(c.lane)?.project : null));
    const runningNow = running().filter(heardCall);
    const runningLanes = new Set(runningNow.map((r) => r.lane));
    const current = new Map(qCurrentLanes.all().map((r) => [r.lane, r.role]));
    const lastCall = new Map(qLastCalls.all().map((c) => [c.lane, c]));
    const agents = qRolesOpen.all().map((r) => {
      const group = groupOf(r.key);
      const qs = group.map(() => '?').join(', ');
      const joins = all(`SELECT * FROM role_joins WHERE role IN (${qs}) ORDER BY event DESC`, ...group).filter((j) => hearsOfWork(j.project) || j.lane === caller);
      if (!joins.length) return null;
      // A chat given no role is known by its lane's name.
      if (!joins.some(here) && r.key === roleKey(joins[0]?.lane ?? '')) return null;
      const lanes = [...current].filter(([l, k]) => group.includes(k) && (!heard() || joins.some((j) => j.lane === l))).map(([l]) => l);
      let last = null;
      for (const lane of lanes) {
        const c = lastCall.get(lane);
        if (c && heardCall(c) && (!last || c.time > last.time)) last = c;
      }
      const seen = [joins[0]?.at ?? r.time, last?.time ?? ''].sort().at(-1);
      const going = runningNow.filter((x) => lanes.includes(x.lane)).sort((a, b) => String(b.since ?? '').localeCompare(String(a.since ?? '')));
      const state = going.length || lanes.some((l) => runningLanes.has(l)) ? 'running' : t - Date.parse(seen) < STATE_ACTIVE_MS ? 'active' : 'idle';
      const titled = joins.filter((j) => j.title);
      const laneWorks = [];
      const seenScene = new Set();
      let primaryWork = null;
      const orderedLanes = [...new Set([joins[0]?.lane, ...lanes].filter(Boolean))];
      for (const l of orderedLanes) {
        const w = workOfLanePart(l);
        if (!w) continue;
        if (!primaryWork) primaryWork = w;
        if (w.scene) {
          const sk = `${w.project}/${w.scene}`;
          if (!seenScene.has(sk)) {
            seenScene.add(sk);
            laneWorks.push({ project: w.project, scene: w.scene, ...(w.scene_name ? { scene_name: w.scene_name } : {}), ...(w.reported ? { reported: true } : {}) });
          }
        }
      }
      return {
        role: r.key, name: r.name, ...drawnAs(r), project: hears(r.project) ? r.project : joins.at(-1).project, class: r.class,
        also: group.slice(1).map((k) => roleRow(k)).filter((x) => hears(x.project)).map((x) => ({ role: x.key, name: x.name, project: x.project, class: x.class })),
        title: titled[0]?.title ?? null,
        state, doing: state === 'idle' ? null : going[0]?.line ?? (last ? lineOf(last) : null),
        team: joins[0]?.team ? { id: joins[0].team, title: teamTitle(joins[0].team) } : null,
        lane: joins[0]?.lane ?? null, source: joins[0]?.source ?? null, works: joins.length, last_seen: seen,
        work: primaryWork,
        scenes: laneWorks,
        recent: titled.filter(here).slice(0, 10).map((j) => ({ title: j.title, time: j.at, project: j.project, class: j.class })),
      };
    }).filter(Boolean);
    const rank = { running: 0, active: 1, idle: 2 };
    agents.sort((a, b) => rank[a.state] - rank[b.state] || String(b.last_seen).localeCompare(String(a.last_seen)));
    return { time: new Date(t).toISOString(), marks: MARKS, agents };
  }

  // One role whole: its works (joins, newest first), the records its lanes changed and the
  // precedents pushed to them while they had the role, and its merges. A role that is merged into
  // another keeps its own history and names where it went; the one it went into has both.
  function roleHistory(keyOrName, { limit = 50, lane = null } = {}) {
    const key = roleKey(keyOrName);
    const row = roleRow(key);
    if (!row) return null;
    const canon = resolve(key);
    const group = canon === key ? groupOf(key) : [key];
    const qs = group.map(() => '?').join(', ');
    const n = Math.max(1, Math.min(500, Number.isInteger(limit) ? limit : 50));
    const works = all(`SELECT * FROM role_joins WHERE role IN (${qs}) ORDER BY event DESC LIMIT ?`, ...group, heard() ? -1 : n).filter((j) => hearsOfWork(j.project) || j.lane === lane).slice(0, n).map(workOut);
    if (!works.length && heard()) return null;
    // The calls of each lane while it had this role: from its join to its next one. A lane's first
    // join also takes the calls it made before.
    const ownKindsSql = OWN_KINDS.map((k) => `'${k}'`).join(', ');
    const callRows = works.length
      ? all(`WITH w AS (
            SELECT r.lane,
              CASE WHEN EXISTS (SELECT 1 FROM role_joins p WHERE p.lane = r.lane AND p.event < r.event) THEN r.at ELSE '' END AS since,
              coalesce((SELECT x.at FROM role_joins x WHERE x.lane = r.lane AND x.event > r.event ORDER BY x.event LIMIT 1), '${LATER}') AS until
            FROM role_joins r WHERE r.role IN (${qs})),
          c AS (SELECT DISTINCT c.id FROM calls c JOIN w ON c.lane = w.lane AND c.time >= w.since AND c.time < w.until),
          d AS (SELECT id FROM c UNION SELECT l.other AS id FROM call_links l JOIN c ON l.call = c.id)
          SELECT x.id, x.time, x.lane, x.project FROM calls x JOIN d ON x.id = d.id ORDER BY x.id DESC`, ...group).filter((c) => hearsOfWork(c.project))
      : [];
    const callMeta = new Map(callRows.map((c) => [c.id, c]));
    const touched = new Map();
    if (callRows.length) {
      const touchLim = Math.max(n * 4, 40);
      const touchRows = callRows.length <= 500
        ? all(`SELECT r.record, r.change, r.kind, r.call FROM call_records r
            WHERE r.call IN (${callRows.map(() => '?').join(', ')})
            AND r.change IN ('created', 'changed') AND coalesce(r.kind, '') NOT IN (${ownKindsSql})
            ORDER BY r.call DESC LIMIT ?`, ...callRows.map((c) => c.id), touchLim)
        : all(`WITH w AS (
            SELECT r.lane,
              CASE WHEN EXISTS (SELECT 1 FROM role_joins p WHERE p.lane = r.lane AND p.event < r.event) THEN r.at ELSE '' END AS since,
              coalesce((SELECT x.at FROM role_joins x WHERE x.lane = r.lane AND x.event > r.event ORDER BY x.event LIMIT 1), '${LATER}') AS until
            FROM role_joins r WHERE r.role IN (${qs})),
          c AS (SELECT DISTINCT c.id FROM calls c JOIN w ON c.lane = w.lane AND c.time >= w.since AND c.time < w.until),
          d AS (SELECT id FROM c UNION SELECT l.other FROM call_links l JOIN c ON l.call = c.id)
          SELECT r.record, r.change, r.kind, r.call FROM call_records r JOIN d ON r.call = d.id
          WHERE r.change IN ('created', 'changed') AND coalesce(r.kind, '') NOT IN (${ownKindsSql})
          ORDER BY r.call DESC LIMIT ?`, ...group, touchLim);
      for (const r of touchRows) {
        if (!touched.has(r.record)) {
          const c = callMeta.get(r.call);
          if (c) touched.set(r.record, { record: r.record, change: r.change, kind: r.kind, time: c.time, lane: c.lane, project: c.project });
        }
      }
    }
    const pushed = [];
    if (callRows.length) {
      const pending = pendingPushedForDb(db);
      const pendingByCall = new Map();
      if (pending && pending.length) {
        for (let pi = 0; pi < pending.length; pi++) {
          const item = pending[pi];
          if (callMeta.has(item.callId)) pendingByCall.set(item.callId, item);
        }
      }
      const need = Math.max(n * 2, 40);
      const candIds = [];
      const candSet = new Set();
      for (let i = 0; i < callRows.length && candIds.length < need; i++) {
        const c = callRows[i];
        const pend = pendingByCall.get(c.id);
        if (pend) {
          for (let idx = pend.offset; idx < pend.ids.length && candIds.length < need; idx++) {
            const rec = pend.ids[idx];
            if (!candSet.has(rec)) { candSet.add(rec); candIds.push(rec); }
          }
        }
        if (candIds.length < need) {
          for (const r of qPushedByCall.all(c.id, need)) {
            if (!candSet.has(r.record)) {
              candSet.add(r.record);
              candIds.push(r.record);
              if (candIds.length >= need) break;
            }
          }
        }
      }
      const pendingItems = pendingByCall.size ? [...pendingByCall.values()] : null;
      for (let i = 0; i < candIds.length; i++) {
        const rec = candIds[i];
        let times = 0;
        let lastCall = null;
        for (const r of qPushedByRec.all(rec)) {
          const c = callMeta.get(r.call);
          if (!c) continue;
          times++;
          if (!lastCall || c.id > lastCall.id) lastCall = c;
        }
        if (pendingItems) {
          for (let pi = 0; pi < pendingItems.length; pi++) {
            const item = pendingItems[pi];
            const pos = pendingIndexOf(item.ids).get(rec);
            if (pos !== undefined && pos >= item.offset) {
              times++;
              const c = callMeta.get(item.callId);
              if (c && (!lastCall || c.id > lastCall.id)) lastCall = c;
            }
          }
        }
        if (times > 0 && lastCall) pushed.push({ precedent: rec, times, last: lastCall.time, project: lastCall.project });
      }
    }
    const canonRow = roleRow(canon);
    return {
      role: row.key, name: row.name, ...drawnAs(row), project: hears(row.project) ? row.project : works.at(-1).project, class: row.class,
      ...(canon !== key ? { merged_into: brief(canonRow) } : {}),
      also: group.slice(1).map((k) => brief(roleRow(k))),
      works, touched: [...touched.values()].slice(0, n), pushed: pushed.slice(0, n),
      merges: all(`SELECT * FROM role_merges WHERE from_role IN (${qs}) OR into_role IN (${qs}) ORDER BY event`, ...group, ...group)
        .map((m) => ({ event: m.event, time: m.time, from: m.from_role, into: m.into_role, applied: !!m.applied, note: m.note })),
    };
  }

  // The owner merges one role into another (by name or key): a record of its own; both histories stay.
  function roleMergeDraft(input = {}) {
    const from = roleKey(input.from);
    const into = roleKey(input.into);
    if (!from) throw new Refusal({ field: 'from', fix: 'from is the name of the role to merge, e.g. "Audio".' });
    if (!into) throw new Refusal({ field: 'into', fix: 'into is the name of the role it becomes part of, e.g. "Sound".' });
    const bad = mergeProblem(db, from, into);
    if (bad) throw new Refusal({ field: bad.field, fix: bad.fix }, bad.status ?? 422);
    const note = input.note === undefined || input.note === null ? null : checkTitle(input.note, 'note');
    return { kind: 'role_merge', project: null, ref: from, about: null, class: 'D', payload: { from, into, ...(note ? { note } : {}) } };
  }

  return {
    joinRole,
    roleRoster,
    roleHistory,
    roleMergeDraft,
    // The role a lane has now (its newest join), as the role it ends at after merges.
    roleOfLane(lane) {
      const k = typeof lane === 'string' ? laneRole(lane) : null;
      if (!k) return null;
      const canon = roleRow(resolve(k));
      const own = roleRow(k);
      return { ...brief(canon), ...(canon.key !== k ? { as: brief(own) } : {}) };
    },
    getRole: (keyOrName) => brief(roleRow(roleKey(keyOrName))),
    // The lane's newest work: its role, title, team and project, or null before it joined one.
    workOfLane(lane) {
      const j = typeof lane === 'string' ? qLaneJoinLast.get(lane) : null;
      return j ? workOut(j) : null;
    },
  };
}

// ---------- what agents read ----------

// seen(project, class): whether a record may go out to agents. precedent(id): a precedent as an
// agent may see it, with its line, or null.
export function roleViews({ store, seen, precedent }) {
  const shown = (x) => !!x && seen(x.project, x.class);
  // bound: a run's project. Its token sees what a role did in that work alone (bound.mjs): the
  // roster's recent titles, and its own role's earlier works, pushed precedents and changed records.
  const within = (bound) => (x) => !bound || x?.project === bound;
  const drawn = (r) => (r.mark ? { mark: r.mark } : {});
  const knownOf = (roster, bound = null) => roster.agents.filter(shown).map((r) => ({
    role: r.role, name: r.name, ...drawn(r), ...(r.also.some(shown) ? { also: r.also.filter(shown).map((a) => a.name) } : {}),
    works: r.works, recent: [...new Set(r.recent.filter(shown).filter(within(bound)).map((w) => w.title))].slice(0, 3), last_seen: r.last_seen,
  }));
  function history(key, { lane = null, limit = 50, bound = null, maxPushed = limit, standingById = null } = {}) {
    const h = store.roleHistory(key, { limit, lane });
    if (!h || !shown(h)) return null;
    const pushed = [];
    for (const p of h.pushed) {
      if (bound && p.project !== bound) continue;
      const view = standingById?.get(p.precedent) ?? precedent(p.precedent);
      if (!view) continue;
      pushed.push({ id: p.precedent, uri: `cut0://precedent/${p.precedent}`, line: view.line, times: p.times });
      if (pushed.length >= maxPushed) break;
    }
    return {
      role: h.role, name: h.name, ...drawn(h), ...(h.merged_into ? { merged_into: h.merged_into } : {}),
      works: h.works.filter(shown).filter(within(bound)).map((w) => ({
        time: w.time, lane: w.lane, ...(lane && w.lane === lane ? { you: true } : {}), source: w.source, title: w.title, team: w.team, ...(w.project ? { project: w.project } : {}),
      })),
      pushed,
      touched: h.touched.filter(within(bound)).map((x) => x.record),
    };
  }
  return {
    // The brief's part: the known roles with their recent titles, and the caller's own role with
    // what it did before (its earlier works, the precedents pushed to it, the records it changed).
    // film: the one briefed (roleRoster).
    brief(lane, bound = null, standingById = null, film = null) {
      const known = knownOf(store.roleRoster({ film, lane }), bound).slice(0, 30);
      const mine = store.roleOfLane(lane);
      const h = mine ? history(mine.role, { lane, limit: 20, bound, maxPushed: 10, standingById }) : null;
      const you = mine && h ? {
        role: mine.role, name: mine.name, ...drawn(mine),
        before: [...new Set(h.works.filter((w) => !w.you && w.title && ofFilm(w, film)).map((w) => w.title))].slice(0, 5),
        pushed: h.pushed.slice(0, 10), touched: h.touched.slice(0, 10),
      } : null;
      const names = known.slice(0, 8).map((r) => `${r.name} (${r.works} work${r.works === 1 ? '' : 's'})`);
      return {
        roles: {
          known, ...(you ? { you } : {}),
          line: `${known.length ? `${known.length} known role${known.length === 1 ? '' : 's'}: ${names.join(', ')}${known.length > 8 ? ', ...' : ''}.` : 'No roles known yet.'}`
            + ' When a job is the same as a known role\'s, give that role\'s name rather than a new one.'
            + (you ? ` You are ${you.name}: ${you.before.length} earlier work${you.before.length === 1 ? '' : 's'}, ${you.pushed.length} precedent${you.pushed.length === 1 ? '' : 's'} pushed to this role before.` : ''),
        },
      };
    },
    read(uri, bound = null) {
      if (uri === 'cut0://roles') return { uri, roles: knownOf(store.roleRoster(), bound) };
      const m = /^cut0:\/\/role\/([^/?#]{1,400})$/.exec(uri ?? '');
      if (!m) return null;
      let name;
      try { name = decodeURIComponent(m[1]); } catch { throw new Refusal({ field: 'uri', fix: 'the role in cut0://role/<role> is its name or key, URL-encoded.' }); }
      const h = history(name);
      if (!h) throw new Refusal({ field: 'uri', fix: `no role ${roleKey(name) || name}. cut0://roles lists them.` }, 404);
      return { uri, ...h };
    },
  };
}
