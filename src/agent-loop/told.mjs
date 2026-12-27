// What each agent has been told by itself, and when: how far in the log each one has heard, which of the
// owner's decisions were put in front of it in words, and which states of a version it was told about.
//
// An agent is a chat's lane and, where the program it runs in says so, the session and the helper in it
// that asked. A new session of a chat starts where the chat's last one was; a helper starts where it was
// started. Nothing is taken as heard until the command that fetched it has printed it and said so, so
// words lost to a command that ran out of time are told again.
//
// Kept beside the event log, outside its hash chain, as how far each lane has read what the owner typed
// is (claude-code/heard.mjs): a record of who heard what is no decision of anyone's. Ids and times
// alone, never a word of what was said. Lost, every agent hears from the place its key was made.
const MOST_TOLD = 50000;
const MOST_PLACES = 5000;
const MOST_SAVES = 20000;

const ready = new WeakSet();
function ensure(db) {
  if (ready.has(db)) return;
  const first = !db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'loop_shown'").get();
  db.exec(`
CREATE TABLE IF NOT EXISTS loop_places (lane TEXT NOT NULL, agent TEXT NOT NULL, upto INTEGER NOT NULL, saves INTEGER NOT NULL, began INTEGER NOT NULL, briefed TEXT, time TEXT NOT NULL, PRIMARY KEY (lane, agent)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS loop_told (n INTEGER PRIMARY KEY, lane TEXT NOT NULL, agent TEXT NOT NULL, ref TEXT NOT NULL, event INTEGER NOT NULL, how TEXT NOT NULL, time TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS loop_told_event ON loop_told (event);
CREATE INDEX IF NOT EXISTS loop_told_lane ON loop_told (lane, time);
CREATE TABLE IF NOT EXISTS loop_saves (n INTEGER PRIMARY KEY, lane TEXT NOT NULL, agent TEXT NOT NULL, branch TEXT NOT NULL, state INTEGER NOT NULL, said TEXT NOT NULL, time TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS loop_saves_state ON loop_saves (branch, state);
CREATE TABLE IF NOT EXISTS loop_wakes (n INTEGER PRIMARY KEY, lane TEXT NOT NULL, time TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS loop_wakes_lane ON loop_wakes (lane, time);
CREATE TABLE IF NOT EXISTS loop_shown (n INTEGER PRIMARY KEY, lane TEXT NOT NULL, hand TEXT NOT NULL, place INTEGER NOT NULL, ref TEXT NOT NULL, kind TEXT NOT NULL, state INTEGER NOT NULL, time TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS loop_shown_ref ON loop_shown (ref, lane);
CREATE INDEX IF NOT EXISTS loop_shown_hand ON loop_shown (hand);
CREATE TABLE IF NOT EXISTS loop_ignored (project TEXT NOT NULL, notice_key TEXT NOT NULL, reason TEXT NOT NULL, time TEXT NOT NULL, PRIMARY KEY (project, notice_key)) WITHOUT ROWID;`);
  // Where the log stood when cut0 began to hand things over: what a chat made before that is no news of its.
  if (first) db.prepare("INSERT INTO loop_shown (lane, hand, place, ref, kind, state, time) SELECT '', '', 0, '', 'from', coalesce(max(id), 0), ? FROM events").run(new Date().toISOString());
  ready.add(db);
}

// The agent of a lane a call comes from: '' for a chat whose program names no session.
export const agentOf = ({ session = null, helper = null } = {}) => (session ? `${session}${helper ? `/${helper}` : ''}` : '');
const sessionOf = (agent) => agent.split('/')[0];

export function createTold({ db, now = () => Date.now() }) {
  ensure(db);
  const q = {
    place: db.prepare('SELECT upto, saves, began, briefed, time FROM loop_places WHERE lane = ? AND agent = ?'),
    newest: db.prepare('SELECT max(upto) AS upto, max(time) AS time FROM loop_places WHERE lane = ?'),
    put: db.prepare(`INSERT INTO loop_places (lane, agent, upto, saves, began, briefed, time) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (lane, agent) DO UPDATE SET upto = max(upto, excluded.upto), saves = max(saves, excluded.saves), briefed = coalesce(excluded.briefed, briefed), time = excluded.time`),
    places: db.prepare('SELECT count(*) AS n FROM loop_places'),
    oldPlaces: db.prepare('DELETE FROM loop_places WHERE (lane, agent) IN (SELECT lane, agent FROM loop_places ORDER BY time LIMIT ?)'),
    say: db.prepare('INSERT INTO loop_told (lane, agent, ref, event, how, time) VALUES (?, ?, ?, ?, ?, ?)'),
    trimTold: db.prepare('DELETE FROM loop_told WHERE n <= (SELECT max(n) FROM loop_told) - ?'),
    ofEvent: db.prepare('SELECT lane, agent, how, min(time) AS time FROM loop_told WHERE event = ? GROUP BY lane, agent ORDER BY time, lane'),
    lastOf: db.prepare('SELECT max(time) AS time FROM loop_told WHERE lane = ?'),
    knows: db.prepare('SELECT 1 FROM loop_told WHERE event = ? AND lane = ? AND agent = ? LIMIT 1'),
    newestOf: db.prepare('SELECT max(event) AS event FROM loop_told WHERE lane = ? AND agent = ?'),
    wake: db.prepare('INSERT INTO loop_wakes (lane, time) VALUES (?, ?)'),
    waked: db.prepare('SELECT count(*) AS n FROM loop_wakes WHERE lane = ? AND time >= ?'),
    trimWakes: db.prepare('DELETE FROM loop_wakes WHERE n <= (SELECT max(n) FROM loop_wakes) - ?'),
    save: db.prepare('INSERT INTO loop_saves (lane, agent, branch, state, said, time) VALUES (?, ?, ?, ?, ?, ?)'),
    saves: db.prepare('SELECT lane, agent, said FROM loop_saves WHERE branch = ? AND state = ?'),
    toldOnce: db.prepare('SELECT 1 FROM loop_saves WHERE lane = ? AND instr(said, ?) LIMIT 1'),
    trimSaves: db.prepare('DELETE FROM loop_saves WHERE n <= (SELECT max(n) FROM loop_saves) - ?'),
    show: db.prepare('INSERT INTO loop_shown (lane, hand, place, ref, kind, state, time) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    shown: db.prepare('SELECT 1 FROM loop_shown WHERE ref = ? AND lane = ? AND state >= ? LIMIT 1'),
    reshown: db.prepare("UPDATE loop_shown SET hand = '' WHERE hand = ?"),
    sent: db.prepare("SELECT hand, time FROM loop_shown WHERE ref = ? AND lane = ? AND time <= ? AND hand <> '' ORDER BY n DESC LIMIT 1"),
    beside: db.prepare('SELECT ref, kind, time FROM loop_shown WHERE hand = ? ORDER BY place'),
    shownFrom: db.prepare("SELECT state FROM loop_shown WHERE lane = '' AND kind = 'from'"),
    trimShown: db.prepare("DELETE FROM loop_shown WHERE n <= (SELECT max(n) FROM loop_shown) - ? AND kind <> 'from'"),
    ignorePut: db.prepare('INSERT OR REPLACE INTO loop_ignored (project, notice_key, reason, time) VALUES (?, ?, ?, ?)'),
    ignoreHas: db.prepare('SELECT reason FROM loop_ignored WHERE project = ? AND notice_key = ?'),
    toldBranchKey: db.prepare('SELECT 1 FROM loop_saves WHERE lane = ? AND branch = ? AND instr(said, ?) LIMIT 1'),
  };
  const iso = () => new Date(now()).toISOString();
  let puts = 0;

  return {
    place: (lane, agent) => q.place.get(lane, agent) ?? null,
    // Where the chat's last session had got to, or null when none has heard anything.
    chatPlace: (lane) => q.newest.get(lane)?.upto ?? null,
    // When one last got an answer by itself, or null.
    lastPlace: (lane) => q.newest.get(lane)?.time ?? null,
    // How far an agent has heard, never back from where it was. upto: of the owner's decisions; saves: of
    // the versions saved; began: where the log stood when it was first heard from.
    put(lane, agent, { upto, saves, began, briefed = false }) {
      q.put.run(lane, agent, upto, saves, began, briefed ? iso() : null, iso());
      if (++puts % 200 === 0 && q.places.get().n > MOST_PLACES) q.oldPlaces.run(MOST_PLACES / 10);
    },
    // The owner's decisions an agent was given in words: [{ ref, event }]. how: 'turn', 'step', 'start',
    // 'woken' or 'asked'.
    said(lane, agent, list, how) {
      if (!list.length) return;
      const at = iso();
      for (const x of list) q.say.run(lane, agent, x.ref, x.event, how, at);
      q.trimTold.run(MOST_TOLD);
    },
    // The agents one decision was put in front of, the first first: [{ lane, agent, how, time }].
    heardBy: (event) => q.ofEvent.all(event).map((r) => ({ lane: r.lane, helper: r.agent.includes('/'), how: r.how, time: r.time })),
    lastSaid: (lane) => q.lastOf.get(lane)?.time ?? null,
    // Whether an agent was told of an event in words, and the newest it was told of, or 0.
    knows: (lane, agent, event) => !!q.knows.get(event, lane, agent),
    newestOf: (lane, agent) => q.newestOf.get(lane, agent).event ?? 0,
    // The turns cut0 started of a chat since a time, in whichever of its windows. wake: one more, unless
    // that makes more than `most`: counted as it is started, whether or not its words are ever printed.
    wakesSince: (lane, time) => q.waked.get(lane, time).n,
    wake(lane, time, most) {
      if (q.waked.get(lane, time).n >= most) return false;
      q.wake.run(lane, iso());
      q.trimWakes.run(MOST_TOLD);
      return true;
    },
    // What a chat handed the person with one address (hand-over.mjs), in the order of it, and whether it did
    // already: the thing in that state or a later one, as often as the same question is held. An address given
    // again with more behind it takes the place of the one before, and what was in that one keeps its time.
    show(lane, hand, things) {
      const at = iso();
      const was = new Map(q.beside.all(hand).map((r) => [r.ref, r.time]));
      q.reshown.run(hand);
      things.forEach((x, i) => q.show.run(lane, hand, i + 1, x.ref, x.kind, x.state, was.get(x.ref) ?? at));
      q.trimShown.run(MOST_SAVES);
    },
    // What a thing was handed over with, before a time: { time, things: [{ ref, kind }] }, or null.
    sentWith(lane, ref, time) {
      const r = q.sent.get(ref, lane, time);
      return r ? { time: r.time, things: q.beside.all(r.hand) } : null;
    },
    shownOnce: (lane, ref, state) => !!q.shown.get(ref, lane, state),
    shownFrom: () => q.shownFrom.get()?.state ?? 0,
    // A state of a version an agent was told of, with the faults it was told, by their names.
    looked(lane, agent, branch, state, keys) {
      q.save.run(lane, agent, branch, state, JSON.stringify(keys), iso());
      q.trimSaves.run(MOST_SAVES);
    },
    // Whether a chat was ever told something by its name, whatever the version it was told it with.
    everSaid: (lane, key) => !!q.toldOnce.get(lane, JSON.stringify(key)),
    // Whether a chat was already told this notice key on this branch (folds repeats across saves).
    saidOnBranch: (lane, branch, key) => !!q.toldBranchKey.get(lane, branch, JSON.stringify(key)),
    // Remember an agent-acknowledged notice (e.g. "backup, ignore") so it stays quiet.
    ignore(project, noticeKey, reason = 'ignored') { q.ignorePut.run(project, String(noticeKey), String(reason).slice(0, 300), iso()); },
    ignored: (project, noticeKey) => q.ignoreHas.get(project, String(noticeKey))?.reason ?? null,
    // Who was told of that state: { mine, chat, anyone }. mine: the names of the faults this agent was
    // told, or null when it was told nothing; chat: whether an agent of the same session was.
    toldOf(lane, agent, branch, state) {
      const rows = q.saves.all(branch, state);
      const same = rows.filter((r) => r.lane === lane && sessionOf(r.agent) === sessionOf(agent));
      const mine = same.filter((r) => r.agent === agent);
      return { mine: mine.length ? new Set(mine.flatMap((r) => JSON.parse(r.said))) : null, chat: same.length > 0, anyone: rows.length > 0 };
    },
  };
}
