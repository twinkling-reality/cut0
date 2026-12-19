// What is written from something the owner keeps private is private too: a rule made of his private noes, a
// check that measures a private rule, his reason for setting one aside, an agent's suggestion that quotes one.
// The class of every event that names such a record, or repeats its words, is worked out here in one place:
// as it is written (store.mjs), and as it is read again from a log of before, where it stands open in the
// hash chain. Those are named in kept_private, and every view has the class they have there.
export const PRIVATE_VIEWS = `
CREATE TABLE IF NOT EXISTS kept_private (event INTEGER PRIMARY KEY, class TEXT NOT NULL);
`;
export const PRIVATE_TABLES = ['kept_private'];

const RANK = { D: 0, P: 1, N: 2 };
const most = (a, b) => (RANK[b] > RANK[a] ? b : a);
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const listed = (v) => (Array.isArray(v) ? v : []);
// The records a text names by their ids, as an agent says where it has a quote from.
const named = (text) => (typeof text === 'string' ? text.match(/\b[a-z]{1,2}\d{1,15}\b/g) ?? [] : []);

// The records each kind of event rests on. What only names a record and says nothing about it, as a check
// that goes or comes back, is not here. A lock in the place of another is of its own version.
const RESTS_ON = {
  precedent: (p) => [p.decision, p.origin, ...listed(p.branches), ...listed(p.supersedes), ...listed(p.cites)],
  check: (p) => (p.retire || p.take_back ? [] : p.decline ? [p.decline, ...listed(p.cites)]
    : [p.precedent, p.proposal, p.measure === 'part.locked' ? null : p.supersedes, ...listed(p.cites)]),
  check_proposal: (p) => [p.precedent, ...named(p.said), ...named(p.why)],
  lift_proposal: (p) => [p.precedent, ...listed(p.precedents), ...named(p.why)],
  lift: (p) => [p.precedent, p.proposal],
  override: (p) => [p.rule],
  conflict: (p) => [...listed(p.between), ...named(p.why)],
  payoff: (p) => [p.setup],
  scene: (p) => [p.accepts, p.declines],
  verdict: (p, ref) => [ref],
  version_state: (p, ref) => [ref],
  version_hold: (p, ref) => [ref],
  note_status: (p, ref) => [ref],
};
// The words of an agent's that may be his, copied while he shared them: [what it gives as his, its own].
const COPIES = {
  check_proposal: (p) => [p.quote, p.said, p.why],
  lift_proposal: (p) => [p.why],
  conflict: (p) => [p.why],
  precedent: (p) => [p.text, ...listed(p.rejected).map((r) => r?.reason)],
};

const statements = new WeakMap();
function ask(db) {
  if (!statements.has(db)) {
    statements.set(db, {
      event: db.prepare('SELECT ref, class FROM events WHERE id = ?'),
      kept: db.prepare('SELECT class FROM kept_private WHERE event = ?'),
      beside: db.prepare("SELECT class FROM precedents WHERE project = ? AND event < ? AND author = 'owner' AND json_extract(data, '$.text') = ? ORDER BY event DESC LIMIT 1"),
      shared: db.prepare("SELECT project FROM settings WHERE name = 'share.private' AND value = 'true'"),
      his: db.prepare(`SELECT id, class, payload FROM events WHERE actor_type = 'owner' AND project = ? AND id < ?
        AND kind IN ('precedent', 'owner_words', 'check', 'verdict', 'version_state', 'version_hold', 'override', 'lift', 'agent_ask', 'answer', 'comment', 'note_status', 'project_premise') ORDER BY id`),
      passed: db.prepare("SELECT event AS id, class, data AS payload FROM precedents WHERE author = 'relayed' AND project = ? AND event < ? ORDER BY event"),
    });
  }
  return statements.get(db);
}

// The class an event is read with: its own, or the more private one of what it rests on.
export const eventClass = (db, id, own) => ask(db).kept.get(id)?.class ?? own ?? ask(db).event.get(id)?.class ?? 'D';
// The class of a record by its id ("t12"), which is its kind and the event that wrote it. Anything else, as
// the name of a file a rule came from, is no record and is open.
export function recordClass(db, id) {
  const m = typeof id === 'string' ? /^[a-z]{1,2}(\d{1,15})$/.exec(id) : null;
  const row = m ? ask(db).event.get(Number(m[1])) : null;
  return row?.ref === id ? eventClass(db, Number(m[1]), row.class) : 'D';
}

const plain = (t) => String(t ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// The same words: equal, or one inside the other when it is long enough to say something.
const repeats = (a, b) => { const [x, y] = [a, b].sort((p, q) => p.length - q.length); return !!x && (x === y || (x.length >= 8 && ` ${y} `.includes(` ${x} `))); };
const wordsIn = (p) => [p?.text, p?.note, p?.reason, p?.kind_of, p?.question, p?.context, p?.premise, p?.verdict?.text, ...listed(p?.rejected).map((r) => r?.reason)].filter((x) => typeof x === 'string').map(plain).filter(Boolean);
// Whether an agent repeats words of his that it could read only as he shared his private ones, and that he
// wrote nowhere in the open. With sharing off no agent has them: what it says then, it has from elsewhere.
function copied(db, at, texts) {
  const mine = texts.filter((t) => typeof t === 'string').map(plain).filter(Boolean);
  if (!mine.length) return false;
  const q = ask(db);
  const open = [];
  const kept = [];
  for (const { project } of q.shared.all()) {
    for (const r of [...q.his.iterate(project, at), ...q.passed.iterate(project, at)]) (eventClass(db, r.id, r.class) === 'D' ? open : kept).push(...wordsIn(parse(r.payload)));
  }
  return mine.some((t) => kept.some((k) => repeats(t, k)) && !open.some((o) => o === t || ` ${o} `.includes(` ${t} `)));
}

// The class to write or read an event with: { id (none before it is written), kind, project, actor, type,
// ref, class, payload }.
export function classFrom(db, ev) {
  const of = RESTS_ON[ev.kind];
  const own = ev.class ?? 'D';
  if (!of || own === 'N') return own;
  const p = ev.payload ?? {};
  const at = ev.id ?? Number.MAX_SAFE_INTEGER;
  let cls = own;
  for (const id of of(p, ev.ref)) if (id) cls = most(cls, recordClass(db, id));
  // His words on a check, the same as on a private rule of his: that rule's, whether it names it or not.
  if (cls === 'D' && ev.kind === 'check' && p.text && ask(db).beside.get(ev.project, at, p.text)?.class === 'P') cls = 'P';
  if (cls === 'D' && ev.type === 'agent' && COPIES[ev.kind] && copied(db, at, COPIES[ev.kind](p))) cls = 'P';
  return cls;
}
