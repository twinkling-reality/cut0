// Levels: where a record applies.
//
//   person    the owner, across everything he makes: his skills, his swipe file, rules for all
//   identity  one brand (a channel, a boat club, a company): its arc, series, look book and rules
//   outlet    one place an identity publishes (a YouTube channel, an Instagram account, a site),
//             with the platform's facts, each with its source and date
//   work      one video or post: a cut0 project, with its media, setups, payoffs and lookbook
//
// Assets and concepts have no level. A precedent's level is a field apart from its reach (item,
// kind, rule): reach says how wide within a level, level says where. A new precedent is work level;
// only the owner lifts one (begin and finish), and an agent may propose a lift citing the works
// where the same call came up. Rules flow down: person to every identity, identity to its outlets
// and works, outlet to its works. Identities never inherit from each other. A lower level that does
// not follow a rule records an override, its own record with the owner's reason, and the rule is
// never edited. Platform facts are not taste: they cannot be overridden, and breaking one is
// flagged. A conflict with no override is listed for the agent and the owner, never settled here.
import { heard, hears } from './own-film.mjs';
import { Refusal, isStr, isObj, unknownFields } from './refusal.mjs';
import { parseSubject, readTime, round6 } from './records.mjs';
import { STAYS } from './clips-out.mjs';

export const LEVELS = ['work', 'outlet', 'identity', 'person'];
export const LOCKS = ['default', 'locked'];
const rank = (l) => LEVELS.indexOf(l ?? 'work');
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const URL_RE = /^https?:\/\/\S{3,490}$/;
const RULE_ID = /^[tq]\d+$/;
// Platform facts a detector can measure, checked on export like the owner's checks.
export const FACT_MEASURES = { 'export.duration': ['min', 'max'] };

// Who writes what. Relayed events carry the owner's chat words and are agent events.
export const LEVEL_KINDS = Object.freeze({
  owner: ['identity', 'outlet', 'placement', 'lift', 'override', 'arc', 'series', 'reference', 'fact', 'setup', 'payoff'],
  agent: ['identity', 'outlet', 'placement', 'override', 'arc', 'series', 'reference', 'fact', 'setup', 'payoff', 'lift_proposal', 'conflict', 'check_proposal'],
  relayed: ['identity', 'outlet', 'placement', 'override', 'arc', 'series', 'reference'],
});
const VOICE = ['identity', 'outlet', 'placement', 'override', 'arc', 'series'];
const RECORD_KINDS = ['fact', 'override', 'arc', 'series', 'setup', 'payoff', 'reference', 'lift_proposal', 'conflict', 'check_proposal'];
const PREFIX = { fact: 'f', override: 'v', arc: 'h', series: 'i', setup: 'm', payoff: 'n', reference: 'z', lift_proposal: 'u', conflict: 'j', check_proposal: 'y' };
export const LEVEL_TYPES = { fact: 'fact', override: 'override', arc: 'arc', series: 'series', setup: 'setup', payoff: 'payoff', reference: 'reference', lift: 'lift_proposal', conflict: 'conflict' };

export const LEVEL_TRIGGERS = `
CREATE TRIGGER IF NOT EXISTS events_level_voice BEFORE INSERT ON events
  WHEN NEW.kind IN (${VOICE.map((k) => `'${k}'`).join(', ')}) AND NEW.actor NOT IN ('owner', 'relayed')
  BEGIN SELECT RAISE(ABORT, 'identities, outlets, placements, overrides, arcs and series are the owner''s, or relayed'); END;
CREATE TRIGGER IF NOT EXISTS events_level_lift BEFORE INSERT ON events
  WHEN NEW.kind = 'precedent' AND NEW.actor <> 'owner' AND coalesce(json_extract(NEW.payload, '$.level'), 'work') <> 'work'
  BEGIN SELECT RAISE(ABORT, 'only the owner records a precedent above its work'); END;
CREATE TRIGGER IF NOT EXISTS events_level_reference BEFORE INSERT ON events
  WHEN NEW.kind = 'reference' AND NEW.actor NOT IN ('owner', 'relayed') AND coalesce(json_extract(NEW.payload, '$.level'), 'work') <> 'work'
  BEGIN SELECT RAISE(ABORT, 'agents add references to a work''s lookbook only'); END;
`;

export const LEVEL_VIEWS = `
CREATE TABLE IF NOT EXISTS identities (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, author TEXT NOT NULL, title TEXT NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS outlets (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, author TEXT NOT NULL, identity TEXT NOT NULL,
  platform TEXT NOT NULL, title TEXT NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS placements (project TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, author TEXT NOT NULL, identity TEXT NOT NULL, outlet TEXT);
CREATE TABLE IF NOT EXISTS precedent_levels (precedent TEXT PRIMARY KEY, project TEXT NOT NULL, level TEXT NOT NULL, identity TEXT, outlet TEXT, lock TEXT, event INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS lifts (event INTEGER PRIMARY KEY, time TEXT NOT NULL, precedent TEXT NOT NULL, from_level TEXT NOT NULL, to_level TEXT NOT NULL, proposal TEXT, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS level_records (id TEXT PRIMARY KEY, kind TEXT NOT NULL, event INTEGER NOT NULL, time TEXT NOT NULL, author TEXT NOT NULL,
  project TEXT, identity TEXT, outlet TEXT, platform TEXT, level TEXT, target TEXT, asset TEXT, in_s REAL, out_s REAL,
  status TEXT NOT NULL, by TEXT, class TEXT NOT NULL, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS level_records_kind ON level_records (kind, status, event);
`;
export const LEVEL_TABLES = ['identities', 'outlets', 'placements', 'precedent_levels', 'lifts', 'level_records'];

// ---------- the views, from events ----------

export function applyLevels(db, ev, p) {
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  switch (ev.kind) {
    case 'precedent':
      run('INSERT OR REPLACE INTO precedent_levels (precedent, project, level, identity, outlet, lock, event) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ev.ref, ev.project, p.level ?? 'work', p.identity ?? null, p.outlet ?? null, p.lock ?? null, ev.id);
      return true;
    case 'identity':
      run('INSERT OR REPLACE INTO identities (id, event, time, author, title, data) VALUES (?, ?, ?, ?, ?, ?)', p.id, ev.id, ev.time, ev.actor, p.title, JSON.stringify(p));
      return true;
    case 'outlet':
      run('INSERT OR REPLACE INTO outlets (id, event, time, author, identity, platform, title, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        p.id, ev.id, ev.time, ev.actor, p.identity, p.platform, p.title, JSON.stringify(p));
      return true;
    case 'placement':
      run('INSERT OR REPLACE INTO placements (project, event, time, author, identity, outlet) VALUES (?, ?, ?, ?, ?, ?)', p.project, ev.id, ev.time, ev.actor, p.identity, p.outlet ?? null);
      return true;
    case 'lift':
      // The owner turns down a lane's lift proposal: the precedent keeps its level.
      if (p.declined) {
        run("UPDATE level_records SET status = 'declined', by = ? WHERE id = ?", `e${ev.id}`, p.proposal);
        return true;
      }
      run('UPDATE precedent_levels SET level = ?, identity = ?, outlet = ?, lock = ?, event = ? WHERE precedent = ?', p.level, p.identity ?? null, p.outlet ?? null, p.lock ?? null, ev.id, p.precedent);
      run('INSERT INTO lifts (event, time, precedent, from_level, to_level, proposal, data) VALUES (?, ?, ?, ?, ?, ?, ?)', ev.id, ev.time, p.precedent, p.from, p.level, p.proposal ?? null, JSON.stringify(p));
      if (p.proposal) run("UPDATE level_records SET status = 'lifted', by = ? WHERE id = ?", `e${ev.id}`, p.proposal);
      return true;
    default:
      if (!RECORD_KINDS.includes(ev.kind)) return false;
      if (p.retire) {
        run("UPDATE level_records SET status = 'retired', by = ? WHERE id = ?", `e${ev.id}`, p.retire);
        return true;
      }
      run(`INSERT INTO level_records (id, kind, event, time, author, project, identity, outlet, platform, level, target, asset, in_s, out_s, status, by, class, data)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      ev.ref, ev.kind, ev.id, ev.time, ev.actor, ev.project ?? null, p.identity ?? null, p.outlet ?? null, p.platform ?? null, p.level ?? null,
      p.rule ?? p.setup ?? p.uses ?? p.precedent ?? p.arc ?? null, p.asset ?? null, p.in_s ?? null, p.out_s ?? null,
      { setup: 'open', lift_proposal: 'open', conflict: 'open', check_proposal: 'open' }[ev.kind] ?? 'standing', ev.class, JSON.stringify(p));
      if (p.supersedes) run("UPDATE level_records SET status = 'superseded', by = ? WHERE id = ?", ev.ref, p.supersedes);
      if (ev.kind === 'payoff') run("UPDATE level_records SET status = 'paid', by = ? WHERE id = ?", ev.ref, p.setup);
      return true;
  }
}

// ---------- reach ----------

export const placementOf = (db, project) => (project ? db.prepare('SELECT identity, outlet FROM placements WHERE project = ?').get(project) ?? null : null);

// Whether a record at a level ({ level, project, identity, outlet }) reaches a work.
export function reaches(db, project, lv) {
  const level = lv.level ?? 'work';
  if (level === 'person') return true;
  if (level === 'work') return lv.project === project;
  const at = placementOf(db, project);
  if (!at) return false;
  return level === 'identity' ? at.identity === lv.identity : !!at.outlet && at.outlet === lv.outlet;
}

const levelRow = (db, id) => db.prepare('SELECT * FROM precedent_levels WHERE precedent = ?').get(id);
export const precedentLevelOf = (db, id) => {
  const r = levelRow(db, id);
  return r ? { level: r.level, ...(r.identity ? { identity: r.identity } : {}), ...(r.outlet ? { outlet: r.outlet } : {}), ...(r.lock ? { lock: r.lock } : {}) } : { level: 'work' };
};

// The level fields of a new precedent: { fields, problems }. Work level unless the owner says
// otherwise; an identity or outlet level needs the work placed. A precedent never replaces one of
// a higher level: that is an override, or a new rule at that level.
export function precedentLevel(db, env, project, input) {
  const problems = [];
  const fail = (field, fix) => problems.push({ field, fix });
  const level = input.level ?? 'work';
  const fields = {};
  if (!LEVELS.includes(level)) fail('level', `level is one of ${LEVELS.join(', ')}.`);
  else if (level !== 'work') {
    if (env.actor !== 'owner') fail('level', 'only the owner records a precedent above its work, on the board. Record it at level "work" and propose a lift with lifts: [{"precedent", "level", "works", "why"}].');
    const at = placementOf(db, project);
    if (['identity', 'outlet'].includes(level) && !at) fail('level', `work ${project} is in no identity yet: place it first (op "place").`);
    else if (level === 'outlet' && !at.outlet) fail('level', `work ${project} has no outlet yet: place it on one first (op "place").`);
    else {
      fields.level = level;
      if (level === 'identity') fields.identity = at.identity;
      if (level === 'outlet') fields.outlet = at.outlet;
    }
    if (input.lock !== undefined) {
      if (!LOCKS.includes(input.lock)) fail('lock', `lock is ${LOCKS.join(' or ')}.`);
      else fields.lock = input.lock;
    }
  } else if (input.lock !== undefined) fail('lock', 'a lock is for rules above one work: identity, outlet or person.');
  for (const id of Array.isArray(input.supersedes) ? input.supersedes : []) {
    const lv = typeof id === 'string' ? levelRow(db, id) : null;
    if (lv && rank(lv.level) > rank(level)) {
      fail('supersedes', `${id} is a rule at level ${lv.level}; a ${level} precedent does not replace it. Override it for this work ({"op": "override", "rule": "${id}", "project", "reason"}), or record the new rule at level ${lv.level}.`);
    }
  }
  return { fields, problems };
}

// ---------- records ----------

function checker() {
  const problems = [];
  const fail = (field, fix) => { problems.push({ field, fix }); return undefined; };
  const text = (v, field, { required = false, max = 2000, fix } = {}) => {
    if (v === undefined || v === null || v === '') return required ? fail(field, fix ?? `add ${field}.`) : undefined;
    if (!isStr(v)) return fail(field, `${field} is text.`);
    if (v.length > max) return fail(field, `${field} is at most ${max} characters.`);
    return v;
  };
  const slug = (v, field, what) => (typeof v === 'string' && SLUG.test(v) && v.length <= 64 ? v : fail(field, `${field} is ${what}: lowercase letters, digits and dashes, e.g. "${field === 'platform' ? 'youtube' : 'my-channel'}".`));
  const done = () => { if (problems.length) throw new Refusal(problems); };
  return { problems, fail, text, slug, done };
}
const voiced = (env) => ['owner', 'relayed'].includes(env.actor);
const relayedBy = (env) => (env.relayed_by ? { relayed_by: env.relayed_by } : {});

// proposeCheck(project, input, fail): the payload of a lane's check proposal (learning.mjs,
// checkProposalDraft), given by the store so that levels does not import learning. The same of a place of
// a film (places.mjs): placeIn(project, place, fail), and placeHad(project, place, but), the one that is
// written down already where it is.
export function levelStore({ db, tx, append, needProject, assetIn, proposeCheck, placeIn, placeHad }) {
  const get = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const identityRow = (id) => (typeof id === 'string' ? get('SELECT * FROM identities WHERE id = ?', id) : null);
  const outletRow = (id) => (typeof id === 'string' ? get('SELECT * FROM outlets WHERE id = ?', id) : null);
  const recordRow = (id, kind) => (typeof id === 'string' ? get(`SELECT * FROM level_records WHERE id = ? ${kind ? 'AND kind = ?' : ''}`, id, ...(kind ? [kind] : [])) ?? null : null);
  const precedentRow = (id) => (typeof id === 'string' ? get('SELECT * FROM precedents WHERE id = ?', id) : null);
  const checkRow = (id) => (typeof id === 'string' ? get('SELECT * FROM checks WHERE id = ?', id) : null);
  const at = (project) => placementOf(db, project);

  // A rule (precedent or check) with its level, or null.
  // What a relay never sets aside: a pick, a no or a delegation the owner made, any standing no
  // whoever recorded it, and a check made from an owner's no or from a standing no.
  function heldRuling(r) {
    const id = r.type === 'check' ? checkRow(r.id)?.precedent : r.id;
    const p = id ? get('SELECT author, kind, status FROM precedents WHERE id = ?', id) : null;
    if (!p) return false;
    if (p.kind === 'rejection' && (p.author === 'owner' || p.status === 'standing')) return true;
    return r.type !== 'check' && p.author === 'owner' && ['pick', 'delegation'].includes(p.kind);
  }
  function ruleOf(id) {
    if (/^t\d+$/.test(id ?? '')) {
      const p = precedentRow(id);
      return p ? { id, type: 'precedent', project: p.project, status: p.status, ...precedentLevelOf(db, id) } : null;
    }
    if (/^q\d+$/.test(id ?? '')) {
      const q = checkRow(id);
      return q ? { id, type: 'check', project: q.project, status: q.status, level: q.level ?? 'work', identity: q.identity, outlet: q.outlet, lock: q.lock } : null;
    }
    return null;
  }
  function rangeOf(project, input, field, c) {
    try {
      const s = parseSubject(input, { project, getAsset: (id) => assetIn(project, id) }, field);
      if (!s.about || s.about.in === null || s.about.in === undefined) return c.fail(field, `${field} is a range of an asset: {"asset", "in", "out"} or "cut0://range/<asset>/<in>-<out>".`);
      return { subject: s.subject, about: s.about, in_s: round6(readTime(s.about.in).toNumber()), out_s: round6(readTime(s.about.out).toNumber()) };
    } catch (e) {
      if (e instanceof Refusal) { c.problems.push(...e.problems); return undefined; }
      throw e;
    }
  }
  const retireDraft = (env, kind, id, c) => {
    const row = recordRow(id, kind);
    if (!row) c.fail('retire', `${JSON.stringify(id)} is not a ${kind}.`);
    else if (['retired', 'superseded'].includes(row.status)) c.fail('retire', `${id} is already ${row.status}.`);
    c.done();
    return { kind, project: row.project, ref: id, class: row.class, payload: { retire: id, ...relayedBy(env) } };
  };
  const supersedesOf = (kind, id, same, c) => {
    if (id === undefined) return undefined;
    const row = recordRow(id, kind);
    if (!row || row.status !== 'standing') return c.fail('supersedes', `${JSON.stringify(id)} is not a standing ${kind}.`);
    if (!same(row)) return c.fail('supersedes', `${id} belongs elsewhere: a ${kind} replaces one of its own place.`);
    return id;
  };

  const checkExtra = (env, obj, allowed, opts) => (env.type !== 'owner' ? unknownFields(obj, allowed, opts) : []);
  const needObj = (a, field, fix) => { if (!isObj(a)) throw new Refusal({ field, fix }); };
  const rejectExtra = (env, obj, allowed, what) => {
    const bad = checkExtra(env, obj, allowed, { what });
    if (bad.length) throw new Refusal(bad);
  };
  const drafts = {
    identity(env, a = {}) {
      needObj(a, 'identity', 'identity is {"id", "title", "about"?}.');
      rejectExtra(env, a, ['id', 'title', 'about'], 'identity');
      const c = checker();
      const id = c.slug(a.id, 'id', 'the identity\'s id');
      const title = c.text(a.title, 'title', { required: true, max: 200, fix: 'add title: the brand\'s name, e.g. the channel\'s name.' });
      const about = c.text(a.about, 'about', { max: 4000 });
      c.done();
      return { kind: 'identity', project: null, ref: id, class: 'D', payload: { id, title, ...(about ? { about } : {}), ...relayedBy(env) } };
    },
    outlet(env, a = {}) {
      needObj(a, 'outlet', 'outlet is {"id", "identity", "platform", "title", "url"?}.');
      rejectExtra(env, a, ['id', 'identity', 'platform', 'title', 'url'], 'outlet');
      const c = checker();
      const id = c.slug(a.id, 'id', 'the outlet\'s id');
      const identity = identityRow(a.identity) ? a.identity : c.fail('identity', `identity ${JSON.stringify(a.identity)} does not exist: make it first.`);
      const platform = c.slug(a.platform, 'platform', 'the platform');
      const title = c.text(a.title, 'title', { required: true, max: 200, fix: 'add title: the account or site name.' });
      const url = a.url === undefined ? undefined : (typeof a.url === 'string' && URL_RE.test(a.url) ? a.url : c.fail('url', 'url is an http or https address.'));
      const old = outletRow(id);
      if (old && identity && old.identity !== identity) c.fail('identity', `outlet ${id} belongs to identity ${old.identity}; an outlet belongs to one identity.`);
      c.done();
      return { kind: 'outlet', project: null, ref: id, class: 'D', payload: { id, identity, platform, title, ...(url ? { url } : {}), ...relayedBy(env) } };
    },
    placement(env, a = {}) {
      needObj(a, 'placement', 'placement is {"project", "identity", "outlet"?}.');
      rejectExtra(env, a, ['project', 'identity', 'outlet'], 'placement');
      needProject(a.project);
      const c = checker();
      const identity = identityRow(a.identity) ? a.identity : c.fail('identity', `identity ${JSON.stringify(a.identity)} does not exist.`);
      let outlet;
      if (a.outlet !== undefined && a.outlet !== null) {
        const o = outletRow(a.outlet);
        if (!o) c.fail('outlet', `outlet ${JSON.stringify(a.outlet)} does not exist.`);
        else if (identity && o.identity !== identity) c.fail('outlet', `outlet ${o.id} belongs to identity ${o.identity}, not ${identity}.`);
        else outlet = o.id;
      }
      c.done();
      return { kind: 'placement', project: a.project, ref: a.project, class: 'D', payload: { project: a.project, identity, ...(outlet ? { outlet } : {}), ...relayedBy(env) } };
    },
    lift(env, a = {}) {
      if (env.actor !== 'owner') throw new Refusal({ field: 'lift', fix: 'only the owner lifts a precedent, on the board. Propose one with lifts: [{"precedent", "level", "works" or "asked", "why"}].' }, 403);
      const c = checker();
      if (a.decline !== undefined) {
        const r = recordRow(a.decline, 'lift_proposal');
        if (!r || r.status !== 'open') throw new Refusal({ field: 'decline', fix: `${JSON.stringify(a.decline)} is not an open lift proposal.` }, 404);
        const reason = c.text(a.reason, 'reason', { max: 2000 });
        c.done();
        return { kind: 'lift', project: r.project, ref: r.id, class: 'D', payload: { precedent: r.target, proposal: r.id, declined: true, ...(reason ? { reason } : {}) } };
      }
      const p = precedentRow(a.precedent);
      if (!p) throw new Refusal({ field: 'precedent', fix: `precedent ${JSON.stringify(a.precedent)} does not exist.` }, 404);
      if (!['standing', 'open'].includes(p.status)) c.fail('precedent', `${p.id} is ${p.status}: lift what replaced it.`);
      const from = precedentLevelOf(db, p.id).level;
      const level = LEVELS.includes(a.level) ? a.level : c.fail('level', `level is one of ${LEVELS.join(', ')}.`);
      if (level && level === from && a.lock === undefined) c.fail('level', `${p.id} is already at level ${level}.`);
      const where = at(p.project);
      const fields = {};
      if (level === 'identity' || level === 'outlet') {
        if (!where) c.fail('level', `work ${p.project} is in no identity yet: place it first.`);
        else if (level === 'outlet' && !where.outlet) c.fail('level', `work ${p.project} has no outlet yet.`);
        else if (level === 'identity') fields.identity = where.identity;
        else fields.outlet = where.outlet;
      }
      if (a.lock !== undefined && (!LOCKS.includes(a.lock) || level === 'work')) c.fail('lock', `lock is ${LOCKS.join(' or ')}, for a level above work.`);
      let proposal;
      if (a.proposal !== undefined) {
        const r = recordRow(a.proposal, 'lift_proposal');
        if (!r || r.status !== 'open' || r.target !== p.id) c.fail('proposal', `${JSON.stringify(a.proposal)} is not an open lift proposal for ${p.id}.`);
        else proposal = r.id;
      }
      const reason = c.text(a.reason, 'reason', { max: 2000 });
      c.done();
      return { kind: 'lift', project: p.project, ref: p.id, class: 'D', payload: { precedent: p.id, from, level, ...fields, ...(a.lock ? { lock: a.lock } : {}), ...(proposal ? { proposal } : {}), ...(reason ? { reason } : {}) } };
    },
    override(env, a = {}) {
      needObj(a, 'override', 'override is {"project" or "outlet", "rule", "reason"} or {"retire"}.');
      rejectExtra(env, a, a.retire !== undefined ? ['retire'] : ['project', 'outlet', 'rule', 'reason'], 'override');
      const c = checker();
      if (a.retire !== undefined) return retireDraft(env, 'override', a.retire, c);
      if ((a.project === undefined) === (a.outlet === undefined)) throw new Refusal({ field: 'project', fix: 'an override is for one work ("project") or one outlet ("outlet"), not both.' });
      let level = 'work';
      let outlet;
      if (a.project !== undefined) needProject(a.project);
      else {
        const o = outletRow(a.outlet);
        if (!o) throw new Refusal({ field: 'outlet', fix: `outlet ${JSON.stringify(a.outlet)} does not exist.` }, 404);
        level = 'outlet';
        outlet = o;
      }
      if (/^f\d+$/.test(a.rule ?? '')) {
        throw new Refusal({ field: 'rule', fix: `${a.rule} is a platform fact: facts are not taste and are not overridden. If it is out of date, record a newer fact with its source and date (facts: [{"supersedes": "${a.rule}", ...}]).` });
      }
      const r = typeof a.rule === 'string' && RULE_ID.test(a.rule) ? ruleOf(a.rule) : null;
      if (!r) throw new Refusal({ field: 'rule', fix: 'rule is the precedent ("t12") or check ("q3") this work or outlet does not follow.' }, 404);
      if (!['standing', 'open'].includes(r.status)) c.fail('rule', `${r.id} is ${r.status}: nothing to override.`);
      if (rank(r.level) <= rank(level)) c.fail('rule', `${r.id} is a ${r.level} rule; an override comes from a level below the rule. Change ${r.id} itself instead.`);
      const reach = level === 'work' ? reaches(db, a.project, r) : r.level === 'person' || (r.level === 'identity' && r.identity === outlet.identity);
      if (!reach) c.fail('rule', `${r.id} does not reach ${a.project ?? a.outlet}: nothing to override.`);
      if (r.lock === 'locked' && env.actor !== 'owner') c.fail('rule', `${r.id} is locked: only the owner overrides it, on the board.`);
      // A relayed override never sets aside an owner's ruling, a standing no, or a check made from
      // either: a relay only makes things stricter. An unlocked owner default with no ruling behind it
      // may be overridden in one work, which only silences its warning there.
      if (env.actor !== 'owner' && heldRuling(r)) c.fail('rule', `${r.id} holds a ruling of the owner's or a standing no, and a relay only makes things stricter: only the owner overrides it, on the board.`);
      const dup = get("SELECT id FROM level_records WHERE kind = 'override' AND status = 'standing' AND target = ? AND coalesce(project, '') = ? AND coalesce(outlet, '') = ?", r.id, a.project ?? '', outlet?.id ?? '');
      if (dup) c.fail('rule', `${r.id} is already overridden here by ${dup.id}.`);
      const reason = c.text(a.reason, 'reason', { required: true, max: 2000, fix: 'add reason: why this work or outlet does not follow the rule, in the owner\'s words.' });
      c.done();
      return {
        kind: 'override', project: a.project ?? null, ref_prefix: PREFIX.override, class: 'D',
        payload: { level, ...(outlet ? { outlet: outlet.id } : {}), rule: r.id, rule_type: r.type, rule_level: r.level, reason, ...relayedBy(env) },
      };
    },
    fact(env, a = {}) {
      needObj(a, 'fact', 'fact is {"platform", "text", "source", "as_of", ...}.');
      const c = checker();
      if (a.retire !== undefined) {
        if (env.actor !== 'owner') throw new Refusal({ field: 'retire', fix: 'only the owner retires a platform fact; record a newer one with supersedes instead.' }, 403);
        return retireDraft(env, 'fact', a.retire, c);
      }
      rejectExtra(env, a, ['platform', 'text', 'source', 'as_of', 'measure', ...new Set(Object.values(FACT_MEASURES).flat()), 'supersedes'], 'fact');
      const platform = c.slug(a.platform, 'platform', 'the platform');
      const text = c.text(a.text, 'text', { required: true, max: 1000, fix: 'add text: the fact as the platform states it, e.g. "A Short is at most 3 minutes long."' });
      const s = isObj(a.source) ? a.source : {};
      if (isObj(a.source)) c.problems.push(...checkExtra(env, a.source, ['url', 'title'], { prefix: 'source', what: 'fact source' }));
      const url = s.url === undefined ? undefined : (typeof s.url === 'string' && URL_RE.test(s.url) ? s.url : c.fail('source.url', 'source.url is an http or https address.'));
      const title = c.text(s.title, 'source.title', { max: 300 });
      if (!url && !title) c.fail('source', 'a fact names its source: {"url": "https://...", "title": "the page or document"}.');
      const asOf = typeof a.as_of === 'string' && DATE.test(a.as_of) && !Number.isNaN(Date.parse(a.as_of)) ? a.as_of : c.fail('as_of', 'as_of is the date the source said this, "YYYY-MM-DD".');
      let measure;
      const condition = {};
      if (a.measure !== undefined) {
        if (!FACT_MEASURES[a.measure]) c.fail('measure', `measure is one of ${Object.keys(FACT_MEASURES).join(', ')}, or left out for a fact no detector measures.`);
        else {
          measure = a.measure;
          for (const k of FACT_MEASURES[measure]) {
            if (a[k] === undefined) continue;
            if (typeof a[k] !== 'number' || !Number.isFinite(a[k]) || a[k] < 0) c.fail(k, `${k} is a number of seconds.`);
            else condition[k] = a[k];
          }
          if (!Object.keys(condition).length) c.fail('max', `a ${measure} fact gives ${FACT_MEASURES[measure].join(' or ')}.`);
        }
      }
      const supersedes = supersedesOf('fact', a.supersedes, (r) => r.platform === platform, c);
      c.done();
      return {
        kind: 'fact', project: null, ref_prefix: PREFIX.fact, class: 'D',
        payload: { platform, text, source: { ...(url ? { url } : {}), ...(title ? { title } : {}) }, as_of: asOf, ...(measure ? { measure, condition } : {}), ...(supersedes ? { supersedes } : {}) },
      };
    },
    arc(env, a = {}) {
      needObj(a, 'arc', 'arc is {"identity", "destination", "words_kind", "routes"?, "supersedes"?}.');
      rejectExtra(env, a, ['identity', 'destination', 'words_kind', 'routes', 'supersedes'], 'arc');
      const c = checker();
      const identity = identityRow(a.identity) ? a.identity : c.fail('identity', `identity ${JSON.stringify(a.identity)} does not exist.`);
      const destination = c.text(a.destination, 'destination', { required: true, max: 4000, fix: 'add destination: where the identity is headed, in the owner\'s words.' });
      if (env.actor !== 'owner' && a.words_kind !== 'verbatim') c.fail('words_kind', 'a relayed arc quotes the owner verbatim: "words_kind": "verbatim".');
      const routes = (Array.isArray(a.routes) ? a.routes : a.routes === undefined ? [] : c.fail('routes', 'routes is a list.') ?? []).slice(0, 10).map((r, i) => {
        if (!isObj(r)) return c.fail(`routes[${i}]`, 'each route is {"text", "when"?}.');
        c.problems.push(...checkExtra(env, r, ['text', 'when'], { prefix: `routes[${i}]`, what: 'arc route' }));
        const t = c.text(r.text, `routes[${i}].text`, { required: true, max: 2000 });
        const when = c.text(r.when, `routes[${i}].when`, { max: 500 });
        return t ? { text: t, ...(when ? { when } : {}) } : null;
      }).filter(Boolean);
      const live = identity ? get("SELECT id FROM level_records WHERE kind = 'arc' AND identity = ? AND status = 'standing'", identity) : null;
      const supersedes = supersedesOf('arc', a.supersedes, (r) => r.identity === identity, c);
      if (live && supersedes !== live.id) c.fail('supersedes', `identity ${identity} has arc ${live.id}: give "supersedes": "${live.id}" to replace it. It is kept, superseded.`);
      c.done();
      return {
        kind: 'arc', project: null, ref_prefix: PREFIX.arc, class: 'D',
        payload: { identity, level: 'identity', destination, words_kind: 'verbatim', ...(routes.length ? { routes } : {}), ...(supersedes ? { supersedes } : {}), ...relayedBy(env) },
      };
    },
    series(env, a = {}) {
      needObj(a, 'series', 'series is {"identity", "title", "about"?, "outlet"?, "playlist"?, "supersedes"?} or {"retire"}.');
      rejectExtra(env, a, a.retire !== undefined ? ['retire'] : ['identity', 'title', 'about', 'outlet', 'playlist', 'supersedes'], 'series');
      const c = checker();
      if (a.retire !== undefined) return retireDraft(env, 'series', a.retire, c);
      const identity = identityRow(a.identity) ? a.identity : c.fail('identity', `identity ${JSON.stringify(a.identity)} does not exist.`);
      const title = c.text(a.title, 'title', { required: true, max: 200 });
      const about = c.text(a.about, 'about', { max: 4000 });
      let outlet;
      if (a.outlet !== undefined) {
        const o = outletRow(a.outlet);
        if (!o || o.identity !== identity) c.fail('outlet', `outlet ${JSON.stringify(a.outlet)} is not an outlet of identity ${identity}.`);
        else outlet = o.id;
      }
      const playlist = c.text(a.playlist, 'playlist', { max: 300 });
      const supersedes = supersedesOf('series', a.supersedes, (r) => r.identity === identity, c);
      c.done();
      return {
        kind: 'series', project: null, ref_prefix: PREFIX.series, class: 'D',
        payload: { identity, level: 'identity', title, ...(about ? { about } : {}), ...(outlet ? { outlet } : {}), ...(playlist ? { playlist } : {}), ...(supersedes ? { supersedes } : {}), ...relayedBy(env) },
      };
    },
    setup(env, a = {}) {
      needObj(a, 'setup', 'setup is {"range", "promise", "arc"?, "class"?}.');
      rejectExtra(env, a, ['project', 'range', 'promise', 'arc', 'class'], 'setup');
      needProject(a.project);
      const c = checker();
      const r = rangeOf(a.project, a.range, 'range', c);
      const promise = c.text(a.promise, 'promise', { required: true, max: 2000, fix: 'add promise: what this moment sets up, that a later work pays off.' });
      const where = at(a.project);
      let arc;
      if (a.arc !== undefined) {
        const row = recordRow(a.arc, 'arc');
        if (!row || row.status !== 'standing' || row.identity !== where?.identity) c.fail('arc', `${JSON.stringify(a.arc)} is not a standing arc of this work's identity.`);
        else arc = row.id;
      }
      const cls = ['D', 'P', 'N'].includes(a.class ?? 'D') ? a.class ?? 'D' : c.fail('class', 'class is D, P or N.');
      c.done();
      return {
        kind: 'setup', project: a.project, ref_prefix: PREFIX.setup, class: cls, about: { asset: r.about.asset, in: r.about.in, out: r.about.out },
        payload: { level: 'work', ...(where ? { identity: where.identity } : {}), range: r.subject, asset: r.about.asset, in_s: r.in_s, out_s: r.out_s, promise, ...(arc ? { arc } : {}) },
      };
    },
    payoff(env, a = {}) {
      needObj(a, 'payoff', 'payoff is {"range", "setup", "text"?, "class"?}.');
      rejectExtra(env, a, ['project', 'range', 'setup', 'text', 'class'], 'payoff');
      needProject(a.project);
      const c = checker();
      const r = rangeOf(a.project, a.range, 'range', c);
      const s = recordRow(a.setup, 'setup');
      const where = at(a.project);
      if (!s) c.fail('setup', `${JSON.stringify(a.setup)} is not a setup.`);
      else if (s.status !== 'open') c.fail('setup', `${s.id} is ${s.status}${s.by ? ` by ${s.by}` : ''}.`);
      else if (s.project !== a.project && (!s.identity || s.identity !== where?.identity)) c.fail('setup', `${s.id} is a setup of ${s.identity ? `identity ${s.identity}` : `work ${s.project}`}; a payoff is in a work of the same identity.`);
      const text = c.text(a.text, 'text', { max: 2000 });
      const cls = ['D', 'P', 'N'].includes(a.class ?? 'D') ? a.class ?? 'D' : c.fail('class', 'class is D, P or N.');
      c.done();
      return {
        kind: 'payoff', project: a.project, ref_prefix: PREFIX.payoff, class: cls, about: { asset: r.about.asset, in: r.about.in, out: r.about.out },
        payload: { level: 'work', ...(where ? { identity: where.identity } : {}), setup: s.id, range: r.subject, asset: r.about.asset, in_s: r.in_s, out_s: r.out_s, ...(text ? { text } : {}) },
      };
    },
    reference(env, a = {}) {
      needObj(a, 'reference', 'reference is {"level", "asset" | "url" | "uses" | "place", "reason", "ai_made", ...} or {"retire"}.');
      rejectExtra(env, a, a.retire !== undefined ? ['retire'] : ['level', 'project', 'identity', 'asset', 'url', 'uses', 'place', 'reason', 'in', 'out', 'ai_made', 'source', 'supersedes'], 'reference');
      const c = checker();
      if (a.retire !== undefined) return retireDraft(env, 'reference', a.retire, c);
      const level = ['person', 'identity', 'work'].includes(a.level) ? a.level : c.fail('level', 'level is "person" (the swipe file), "identity" (its look book) or "work" (this work\'s lookbook).');
      if (level && level !== 'work' && !voiced(env)) c.fail('level', 'agents add references to a work\'s lookbook only ("level": "work"); the owner keeps the swipe file and the look book.');
      let identity = null;
      let project = null;
      if (level === 'work') { needProject(a.project); project = a.project; identity = at(project)?.identity ?? null; }
      if (level === 'identity') {
        identity = a.identity ?? (a.project ? at(a.project)?.identity : undefined);
        if (!identityRow(identity)) c.fail('identity', 'a look book reference names its identity, or a placed work ("project").');
      }
      const given = ['asset', 'url', 'uses', 'place'].filter((k) => a[k] !== undefined);
      if (given.length !== 1) c.fail('asset', 'a reference is one of: "asset" (an asset id), "url" (where it is online), "uses" (a reference from the swipe file or look book) or "place" (a place of this film that the person loved or turned down).');
      let used = null;
      if (a.asset !== undefined && !(typeof a.asset === 'string' && get('SELECT id FROM assets WHERE id = ?', a.asset))) c.fail('asset', `asset ${JSON.stringify(a.asset)} is not known to cut0.`);
      if (a.url !== undefined && !(typeof a.url === 'string' && URL_RE.test(a.url))) c.fail('url', 'url is an http or https address.');
      if (a.uses !== undefined) {
        used = recordRow(a.uses, 'reference');
        const ok = used && used.status === 'standing' && rank(used.level) > rank(level)
          && (used.level === 'person' || (used.level === 'identity' && used.identity === identity));
        if (!ok) c.fail('uses', `${JSON.stringify(a.uses)} is not a standing reference from the swipe file or this identity's look book.`);
      }
      let place = null;
      if (a.place !== undefined) {
        if (level && level !== 'work') c.fail('place', 'a place is written down in the film it is in ("level": "work"). For all their films the person keeps it.');
        else if (project) place = placeIn(project, a.place, c.fail) ?? null;
      }
      const supersedes = supersedesOf('reference', a.supersedes, (r) => !!place && r.project === project && !!JSON.parse(r.data).place, c);
      const had = place && !c.problems.length ? placeHad(project, place, supersedes ?? null) : null;
      if (had) c.fail('place', `${had.id} is that place already: give "supersedes": "${had.id}" beside place to write it anew.`);
      const reason = c.text(a.reason, 'reason', { required: true, max: 2000, fix: a.place === undefined ? 'add reason: why this reference, for this use.' : 'add reason: in one sentence what makes it work, or why it does not.' });
      let range;
      if (a.in !== undefined || a.out !== undefined) {
        const ok = [a.in, a.out].every((x) => typeof x === 'number' && Number.isFinite(x) && x >= 0) && a.in < a.out;
        if (place) c.fail('in', 'a place has its seconds in itself: give from and to in place.');
        else if (!ok) c.fail('in', 'in and out are seconds into the reference, in before out.');
        else range = { in: a.in, out: a.out };
      }
      let aiMade = a.ai_made;
      if (aiMade === undefined && used) aiMade = JSON.parse(used.data).ai_made;
      if (typeof aiMade !== 'boolean' && !(used && aiMade === null) && !place?.common) c.fail('ai_made', 'say whether the reference was made by AI: "ai_made": true or false. Nothing goes in unmarked.');
      const source = c.text(a.source, 'source', { max: 500 });
      c.done();
      const base = used ? JSON.parse(used.data) : {};
      return {
        kind: 'reference', project, ref_prefix: PREFIX.reference, class: 'D',
        payload: {
          level, ...(identity ? { identity } : {}), ...(a.asset ? { asset: a.asset } : base.asset && !base.loved ? { asset: base.asset } : {}), ...(a.url ? { url: a.url } : base.url ? { url: base.url } : {}),
          ...(used ? { uses: used.id } : {}), ...(place ? { place } : {}), reason, ...(range ? { range } : {}), ...(place?.common ? {} : { ai_made: aiMade }), ...(source ? { source } : {}), ...(supersedes ? { supersedes } : {}), ...relayedBy(env),
        },
      };
    },
    lift_proposal(env, a = {}) {
      needObj(a, 'lift', 'lift is {"precedent", "level", "works" or "asked", "precedents"?, "why"}.');
      rejectExtra(env, a, ['precedent', 'level', 'works', 'asked', 'precedents', 'why'], 'lift');
      const c = checker();
      const p = precedentRow(a.precedent);
      if (!p) throw new Refusal({ field: 'precedent', fix: `precedent ${JSON.stringify(a.precedent)} does not exist.` }, 404);
      if (!['standing', 'open'].includes(p.status)) c.fail('precedent', `${p.id} is ${p.status}.`);
      const from = precedentLevelOf(db, p.id).level;
      const level = LEVELS.includes(a.level) && rank(a.level) > rank(from) ? a.level : c.fail('level', `level is one above ${p.id}'s level (${from}): ${LEVELS.filter((l) => rank(l) > rank(from)).join(', ')}.`);
      const works = Array.isArray(a.works) ? [...new Set(a.works)] : [];
      // What the owner said in chat when they asked for it to hold wider: that stands for works where the call came up. It only asks them.
      const asked = c.text(a.asked, 'asked', { max: 2000 });
      if (!asked && (!works.length || works.length > 50)) c.fail('works', 'works lists the other works (project ids) where the owner made the same call: 1 to 50. If the owner asked for it to hold wider, give their words, letter for letter, as asked in place of works.');
      const here = at(p.project);
      works.forEach((w, i) => {
        if (typeof w !== 'string' || !hears(w) || !get('SELECT id FROM projects WHERE id = ?', w)) return c.fail(`works[${i}]`, `work ${JSON.stringify(w)} does not exist.`);
        if (w === p.project) return c.fail(`works[${i}]`, `${w} is the precedent's own work: cite the other works where the call came up, or, if the owner asked for it to hold wider, give their words as asked.`);
        const there = at(w);
        if (level === 'identity' && (!here || there?.identity !== here.identity)) return c.fail(`works[${i}]`, `${w} is not in the same identity as ${p.project}: an identity rule rests on works of that identity.`);
        if (level === 'outlet' && (!here?.outlet || there?.outlet !== here.outlet)) return c.fail(`works[${i}]`, `${w} is not on the same outlet as ${p.project}.`);
        return null;
      });
      const evidence = (Array.isArray(a.precedents) ? a.precedents : []).slice(0, 50);
      evidence.forEach((id, i) => {
        const e = precedentRow(id);
        if (!e || !works.includes(e.project)) c.fail(`precedents[${i}]`, `${JSON.stringify(id)} is not a precedent of the cited works.`);
      });
      const why = c.text(a.why, 'why', { required: true, max: 2000, fix: 'add why: what recurs across the works.' });
      c.done();
      return { kind: 'lift_proposal', project: p.project, ref_prefix: PREFIX.lift_proposal, class: 'D', payload: { precedent: p.id, from, level, works, ...(asked ? { asked } : {}), ...(evidence.length ? { precedents: evidence } : {}), why } };
    },
    conflict(env, a = {}) {
      needObj(a, 'conflict', 'conflict is {"between", "why"}.');
      rejectExtra(env, a, ['project', 'between', 'why'], 'conflict');
      needProject(a.project);
      const c = checker();
      const between = Array.isArray(a.between) ? [...new Set(a.between)] : [];
      if (between.length < 2 || between.length > 5) c.fail('between', 'between lists the 2 to 5 rules that clash: precedents ("t12"), checks ("q3") or platform facts ("f2").');
      between.forEach((id, i) => {
        if (/^f\d+$/.test(id ?? '')) { if (!recordRow(id, 'fact')) c.fail(`between[${i}]`, `${id} is not a platform fact.`); return; }
        const r = typeof id === 'string' ? ruleOf(id) : null;
        if (!r || !reaches(db, a.project, r)) c.fail(`between[${i}]`, `${JSON.stringify(id)} is not a rule that reaches ${a.project}.`);
      });
      const why = c.text(a.why, 'why', { required: true, max: 2000, fix: 'add why: how the rules clash, for the owner.' });
      c.done();
      return { kind: 'conflict', project: a.project, ref_prefix: PREFIX.conflict, class: 'D', payload: { between, why } };
    },
    // A lane suggests a check to the owner (learning.mjs, checkProposalDraft). Only the owner makes
    // it a check, with op check and its proposal; a lane never accepts one.
    check_proposal(env, a = {}) {
      needObj(a, 'check_proposal', 'a check proposal is {"measure", the measure\'s numbers and words, "quote" and "said" or "acts", "precedent"?, "why"?}.');
      if (env.actor === 'owner') throw new Refusal({ field: 'check_proposal', fix: 'the owner makes a check himself: op check, with measure and its numbers.' }, 403);
      needProject(a.project);
      const c = checker();
      const payload = proposeCheck(a.project, a, c.fail);
      c.done();
      return { kind: 'check_proposal', project: a.project, ref_prefix: PREFIX.check_proposal, class: 'D', payload };
    },
  };

  // Write one record from a lane or the lead (relayed). The owner's go through begin and finish.
  function addLevel(env, kind, input) {
    if (!drafts[kind]) throw new Refusal({ field: 'kind', fix: `kind is one of ${Object.keys(drafts).join(', ')}.` });
    if (kind === 'lift') return drafts.lift(env, input);
    const d = drafts[kind](env, input);
    return tx(() => {
      const ev = append({ ...env, project: d.project ?? null, ref: d.ref_prefix ? (id) => `${d.ref_prefix}${id}` : d.ref, about: d.about ?? undefined, class: d.class }, d.kind, d.payload);
      return { id: ev.ref, event: ev.id };
    });
  }

  // What the person keeps for all their films, as loved.mjs puts it together: theirs, or as they said so in a chat (place-said.mjs).
  function keepForAll(env, project, payload) {
    if (!voiced(env) || payload.level !== 'person' || !payload.loved) throw new Refusal({ field: 'loved', fix: 'only what the person said or pressed keeps something for all their films.' }, 403);
    return tx(() => { const ev = append({ ...env, project, ref: (id) => `${PREFIX.reference}${id}`, class: 'D' }, 'reference', { ...payload, ...relayedBy(env) }); return { id: ev.ref, event: ev.id }; });
  }

  // ---------- reading ----------

  const recordOut = (row) => {
    if (!row) return null;
    const p = JSON.parse(row.data);
    const { retire: _r, ...rest } = p;
    if (row.kind === 'check_proposal') return { id: row.id, type: 'check_proposal', time: row.time, author: row.author, project: row.project, status: row.status, ...(row.by ? { by: row.by } : {}), ...(row.class === 'D' ? {} : { class: row.class }), ...rest };
    return { id: row.id, type: row.kind === 'lift_proposal' ? 'lift' : row.kind, uri: `cut0://${row.kind === 'lift_proposal' ? 'lift' : row.kind}/${row.id}`, time: row.time, author: row.author, ...(row.project ? { project: row.project } : {}), status: row.status, ...(row.by ? { by: row.by } : {}), class: row.class, ...rest };
  };
  // What is placed above its film reaches a film from another: an agent that does not hear of that other one
  // (own-film.mjs) is told it without where it comes from, and nothing that is that film's own.
  const ABOVE = ['reference', 'fact', 'arc', 'series'];
  const hearsClip = (asset) => !asset || !heard() || heard().some((film) => !!assetIn(film, asset));
  const asHeard = (r) => {
    if (hears(r?.project) && (r?.project || hearsClip(r?.asset))) return r;
    const { project: _p, asset: _a, range: _r, loved: _l, place: _t, ...rest } = r;
    return rest;
  };
  const records = (kind, where = '', ...args) => all(`SELECT * FROM level_records WHERE kind = ? ${where} ${['setup', 'payoff'].includes(kind) ? `AND ${STAYS('level_records')}` : ''} ORDER BY event`, kind, ...args)
    .filter((row) => hears(row.project) || (ABOVE.includes(kind) && row.level !== 'work')).map(recordOut).map(asHeard);
  const identityOut = (row) => (row ? { id: row.id, uri: `cut0://identity/${row.id}`, level: 'identity', title: row.title, ...(JSON.parse(row.data).about ? { about: JSON.parse(row.data).about } : {}), time: row.time } : null);
  const factsOf = (platform) => records('fact', "AND platform = ? AND status = 'standing'", platform);
  const outletOut = (row) => (row ? { id: row.id, uri: `cut0://outlet/${row.id}`, level: 'outlet', identity: row.identity, platform: row.platform, title: row.title, ...(JSON.parse(row.data).url ? { url: JSON.parse(row.data).url } : {}), facts: factsOf(row.platform) } : null);

  // The checks that reach a work, each with its level and whether an override here sets it aside.
  function checksFor(project, { overrides = null } = {}) {
    const o = overrides ?? overridesIn(project);
    // What the owner keeps (learning.mjs KEEP_MEASURES) is no rule to set against another.
    return all("SELECT * FROM checks WHERE status = 'standing' AND measure NOT IN ('shot.kept', 'part.locked') ORDER BY event").filter((q) => reaches(db, project, { level: q.level ?? 'work', project: q.project, identity: q.identity, outlet: q.outlet }))
      .map((q) => ({ q, d: JSON.parse(q.data) }))
      // One about a clip that only another film has measures nothing here.
      .filter(({ q, d }) => hears(q.project) || hearsClip(d.asset))
      .map(({ q, d }) => {
        return { id: q.id, measure: q.measure, condition: d.condition, ...(d.asset ? { asset: d.asset } : {}), level: q.level ?? 'work', ...(hears(q.project) ? { project: q.project } : {}), ...(q.lock ? { lock: q.lock } : {}), ...(o.has(q.id) ? { overridden_here: o.get(q.id) } : {}) };
      });
  }
  // Standing overrides that apply in a work: its own, and its outlet's. Map of rule id to override.
  // Work-level overrides always take precedence over outlet-level overrides regardless of event order.
  function overridesIn(project, where = undefined) {
    const w = where === undefined ? at(project) : where;
    const outlet = w?.outlet ?? '';
    const rows = all("SELECT * FROM level_records WHERE kind = 'override' AND status = 'standing' AND (project = ? OR (outlet = ? AND project IS NULL)) ORDER BY CASE WHEN level = 'outlet' THEN 0 ELSE 1 END, event", project, outlet);
    return new Map(rows.map((r) => [r.target, { id: r.id, level: r.level, reason: JSON.parse(r.data).reason }]));
  }

  // What clashes in a work and has no override: checks of one measure (on the same asset, or the
  // whole film) with different conditions, checks a platform fact rules out, and conflicts lanes
  // reported. Never settled here.
  function conflictsOf(project, { where = undefined, overrides = null, checks: givenChecks = null, outlet: givenOutlet = undefined } = {}) {
    const out = [];
    const w = where === undefined ? at(project) : where;
    const here = overrides ?? overridesIn(project, w);
    const checks = (givenChecks ?? checksFor(project, { overrides: here })).filter((q) => !q.overridden_here);
    const byMeasure = new Map();
    for (const q of checks) { const k = `${q.measure}|${q.asset ?? ''}`; if (!byMeasure.has(k)) byMeasure.set(k, []); byMeasure.get(k).push(q); }
    for (const [k, list] of byMeasure) {
      const measure = k.split('|')[0];
      if (new Set(list.map((q) => JSON.stringify(q.condition))).size > 1) {
        out.push({
          type: 'checks',
          between: list.map((q) => q.id),
          levels: list.map((q) => ({ id: q.id, level: q.level, ...(q.lock ? { lock: q.lock } : {}) })),
          line: `${list.map((q) => `${q.id} (${q.level}) ${JSON.stringify(q.condition)}`).join(' and ')} are ${measure} checks that differ, and no override here says which holds. Ask the owner.`,
        });
      }
    }
    const platform = givenOutlet !== undefined ? (givenOutlet?.platform ?? null) : (w?.outlet ? outletRow(w.outlet)?.platform : null);
    for (const f of platform ? factsOf(platform).filter((x) => x.measure) : []) {
      for (const q of checks.filter((x) => x.measure === f.measure)) {
        const lo = Math.max(q.condition.min ?? 0, f.condition.min ?? 0);
        const hi = Math.min(q.condition.max ?? Infinity, f.condition.max ?? Infinity);
        if (lo > hi) out.push({ type: 'fact', between: [q.id, f.id], line: `check ${q.id} cannot be met on ${platform}: the platform fact ${f.id} says "${f.text}" (${f.source.url ?? f.source.title}, ${f.as_of}). Facts are not overridden; ask the owner to change the check.` });
      }
    }
    for (const r of records('conflict', "AND project = ? AND status = 'open'", project)) {
      const live = r.between.every((id) => (/^f/.test(id) ? recordRow(id, 'fact')?.status === 'standing' : ['standing', 'open'].includes(ruleOf(id)?.status)));
      if (live && !r.between.some((id) => here.has(id))) out.push({ type: 'reported', id: r.id, between: r.between, line: `${r.author} reports that ${r.between.join(' and ')} clash: ${r.why}` });
    }
    return out;
  }

  // Open setups an agent plans with: those of the work's identity (or of the work when it has none).
  const openSetups = (project, where = undefined) => {
    const w = where === undefined ? at(project) : where;
    return w ? records('setup', "AND identity = ? AND status = 'open'", w.identity) : records('setup', "AND project = ? AND status = 'open'", project);
  };
  function referencesFor(project, where = undefined) {
    const w = where === undefined ? at(project) : where;
    const identity = w?.identity;
    return {
      person: records('reference', "AND level = 'person' AND status = 'standing'"),
      identity: identity ? records('reference', "AND level = 'identity' AND identity = ? AND status = 'standing'", identity) : [],
      // A place of the film itself is told where what they love and turn down is (like-before.mjs).
      work: records('reference', "AND level = 'work' AND project = ? AND status = 'standing' AND json_extract(data, '$.place') IS NULL", project),
    };
  }

  // The levels a work sits in, for brief: the work, its identity and outlet with their records,
  // each labelled with its level.
  function levelsOf(project) {
    const where = at(project);
    const identity = identityOut(where ? identityRow(where.identity) : null);
    const outlet = outletOut(where?.outlet ? outletRow(where.outlet) : null);
    const arcs = identity ? records('arc', "AND identity = ? AND status = 'standing'", identity.id) : [];
    const series = identity ? records('series', "AND identity = ? AND status = 'standing'", identity.id) : [];
    const overridesMap = overridesIn(project, where);
    const overrides = [...overridesMap.entries()].map(([rule, o]) => ({ ...o, rule }));
    const checks = checksFor(project, { overrides: overridesMap });
    const conflicts = conflictsOf(project, { where, overrides: overridesMap, checks, outlet });
    const lifts = records('lift_proposal', "AND project = ? AND status = 'open'", project);
    const proposed = records('check_proposal', "AND project = ? AND status = 'open'", project);
    const setups = openSetups(project, where);
    const line = identity
      ? `Work ${project} is in identity ${identity.id}${outlet ? ` on outlet ${outlet.id} (${outlet.platform})` : ', with no outlet yet'}: ${arcs.length ? 'an arc' : 'no arc yet'}, ${series.length} series, ${setups.length} open setup${setups.length === 1 ? '' : 's'}, ${conflicts.length} conflict${conflicts.length === 1 ? '' : 's'} to show the owner.`
      : `Work ${project} is in no identity yet: only its own records and the owner's person-level rules reach it.`;
    return {
      work: { id: project, level: 'work' }, identity, outlet, person: { level: 'person' },
      arcs, series, open_setups: setups, checks, check_proposals: proposed, overrides, conflicts, lift_proposals: lifts, references: referencesFor(project, where), line,
    };
  }

  function identityView(id) {
    const row = identityRow(id);
    if (!row) return null;
    return {
      identity: identityOut(row),
      outlets: all('SELECT * FROM outlets WHERE identity = ? ORDER BY event', id).map(outletOut),
      works: all('SELECT project FROM placements WHERE identity = ? ORDER BY event', id).map((r) => r.project).filter(hears),
      arcs: records('arc', 'AND identity = ?', id),
      series: records('series', 'AND identity = ?', id),
      precedents: all("SELECT precedent FROM precedent_levels WHERE level = 'identity' AND identity = ? ORDER BY event", id).map((r) => r.precedent),
      outlet_precedents: all("SELECT l.precedent FROM precedent_levels l JOIN outlets o ON o.id = l.outlet WHERE l.level = 'outlet' AND o.identity = ? ORDER BY l.event", id).map((r) => r.precedent),
      person_precedents: all("SELECT precedent FROM precedent_levels WHERE level = 'person' ORDER BY event").map((r) => r.precedent),
      checks: all("SELECT id, project, data FROM checks WHERE status = 'standing' AND ((level = 'identity' AND identity = ?) OR level = 'person') ORDER BY event", id)
        .filter((r) => hears(r.project) || hearsClip(JSON.parse(r.data).asset)).map((r) => r.id),
      setups: records('setup', 'AND identity = ?', id),
      payoffs: records('payoff', 'AND identity = ?', id),
      look_book: records('reference', "AND level = 'identity' AND identity = ? AND status = 'standing'", id),
      overrides: records('override', "AND status = 'standing'").filter((o) => {
        const r = ruleOf(o.rule);
        return r && (r.level === 'person' || r.identity === id || (r.outlet && outletRow(r.outlet)?.identity === id));
      }),
    };
  }

  // The person's skill with each concept met in a guide: met (a guide step with the technique,
  // per work), guided (done or stuck with help), unaided (done without help) and explained (the
  // owner's own words). Learned is only unaided in a later work than the first meeting. No scores.
  // of: the films it is counted over.
  function skills(of = () => true) {
    const steps = new Map();
    const met = new Map();
    for (const g of all('SELECT id, event, time, project, data FROM guides ORDER BY event').filter((x) => of(x.project))) {
      for (const sg of JSON.parse(g.data).subgoals ?? []) {
        for (const s of sg.steps ?? []) {
          if (!s.technique) continue;
          steps.set(`${g.id}:${s.n}`, s.technique);
          if (!met.has(s.technique)) met.set(s.technique, new Map());
          const m = met.get(s.technique);
          if (!m.has(g.project)) m.set(g.project, { work: g.project, time: g.time, event: g.event, guide: g.id });
        }
      }
    }
    const out = new Map();
    const skill = (t) => {
      if (!out.has(t)) out.set(t, { concept: t, met: [...(met.get(t)?.values() ?? [])], guided: [], unaided: [], explained: [] });
      return out.get(t);
    };
    for (const t of met.keys()) skill(t);
    for (const p of all('SELECT * FROM practice ORDER BY event').filter((x) => of(x.project))) {
      const t = steps.get(`${p.guide}:${p.step}`);
      if (!t) continue;
      const s = skill(t);
      const first = s.met[0];
      const base = { work: p.project, time: p.time, guide: p.guide, step: p.step };
      if (p.state === 'done-unaided') s.unaided.push({ ...base, later_work: !!first && p.project !== first.work && p.event > first.event });
      else if (p.state === 'explained') s.explained.push({ ...base, words: JSON.parse(p.data).text ?? null });
      else if (['done', 'stuck'].includes(p.state)) s.guided.push({ ...base, state: p.state, ...(p.fade ? { fade: p.fade } : {}) });
    }
    return [...out.values()].map((s) => {
      const c = get('SELECT label FROM concepts WHERE id = ?', s.concept);
      const learned = s.unaided.some((u) => u.later_work);
      const firstWork = s.met[0]?.work;
      return {
        ...s, uri: `cut0://concept/${s.concept}`, label: c?.label ?? s.concept, met: s.met.map(({ event: _e, ...m }) => m), learned,
        line: learned ? `${c?.label ?? s.concept}: learned, done unaided in a later work than ${firstWork}.`
          : `${c?.label ?? s.concept}: met in ${s.met.length} work${s.met.length === 1 ? '' : 's'}, guided ${s.guided.length} time${s.guided.length === 1 ? '' : 's'}${s.unaided.length ? ', unaided only in the work where it was first met' : ''}; not learned yet.`,
      };
    });
  }

  return {
    levelDraft: (env, kind, input) => drafts[kind](env, input),
    addLevel, keepForAll,
    placementOf: (project) => at(project),
    // Whether a rule placed above its film reaches another.
    reachesFilm: (project, lv) => reaches(db, project, lv),
    // Whether a clip is in a film the call hears of.
    hearsClip,
    getIdentity: (id) => identityOut(identityRow(id)),
    listIdentities: () => all('SELECT * FROM identities ORDER BY event').map(identityOut),
    getOutlet: (id) => outletOut(outletRow(id)),
    getLevelRecord: (type, id) => {
      const row = recordRow(id, LEVEL_TYPES[type]);
      return row ? recordOut(row) : null;
    },
    // Such a record as whoever hears of some films alone may have it: of another film's, nothing that is that film's own.
    levelHeard: asHeard,
    // Open check proposals for a work, oldest first.
    checkProposals: (project) => records('check_proposal', "AND project = ? AND status = 'open'", project),
    overridesIn, conflictsOf, checksFor, levelsOf, identityView, skills, referencesFor, openSetups,
  };
}
