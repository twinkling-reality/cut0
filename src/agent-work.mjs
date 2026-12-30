// What each chat does on a film, as the owner reads it: which chats work now, since when and on what
// in their own words, how many helpers each has, what it made today and how much it only read.
//
//   GET /api/board/agent-work?project=[&asks=]   { project, time, since, chats, asked }
//     chats      each chat with a step, or with something it made, in the film since the day began,
//                and each that asked one of `asks`; working ones first, then by their last step:
//                { id, keys, name, working, since, last, helpers, doing, made, counts, read, notes }
//                  (versions read from a folder whose writer cut0 does not know stand under one
//                  entry of their own, FOLDER, that never works; and cut0 itself stands among them
//                  while it looks at the pictures of new clips, or waits to: OWN)
//       id         the same for the chat from one read to the next; it is no name
//       keys       the lanes it calls with, its helpers' too
//       since      when the stretch of work it is in began, no pause in it longer than ten minutes;
//                  null when it does not work now
//       helpers    { today, working }: the agents that worked under it, and those that do now
//       doing      { text, time }: one sentence of its own on what it works on (or did, when it has
//                  stopped): the step it marked as in progress on its task list, what its newest
//                  checkpoint says, or the title it gave the helper that works now; else null
//       made       newest first, at most MADE_MOST ({ counts } says how many of each kind in all):
//                  { kind, id, time, scene, place, text }, kind version, question, change, rule, post
//                  or file; text the name, the question, the rule or the title
//       waits      true for cut0 itself while it waits; not there else
//       read       how many different clips it and its helpers read today
//       notes      how many notes on clips they wrote today
//     asked      { <id>: <chat's id> } for each record in `asks` (ids with commas, at most ASKS_MOST)
//                that a chat made: whose question it is
//
// A chat is one conversation. A key cut0 gave (lane "chat-1"), the lanes minted under it, and the
// Claude Code session that calls with it (claude-code:<session>, its helpers after a dot) are one: the
// activity log ties a call it heard at its door to the same call in the session (call_links). A key
// that several sessions call with belongs to each of them for what it made there.
//
// Everything is worked out from the log and the activity log as they stand; nothing is kept.
import { Refusal, checkProjectId, singleLine } from './refusal.mjs';
import { UNTITLED, chatName } from './board/chat-words.js';
import { foldPlan } from './claude-code/connector.mjs';
import { OWNER_READER } from './footage/common.mjs';
import { lookedAt, readHappenings } from './happenings.mjs';
import { allLooking } from './happenings/working.mjs';
import { MEASURES } from './learning.mjs';
import { treesOf } from './trees.mjs';
import { takesBack } from './graph/withdraw.mjs';

export const ACTIVE_MS = 10 * 60 * 1000;
export const MADE_MOST = 200;
export const ASKS_MOST = 200;
const SENTENCE_MOST = 160;
const CC = 'claude-code:';
const CLIP = 'a[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]';
// What a chat makes that he would look at, and its notes on clips, which are only counted.
const MAKES = ['branch', 'version_state', 'decision', 'post', 'scene_proposal', 'check_proposal', 'lift_proposal', 'export'];
const NOTES = ['claim', 'range_fact'];
// The lane of versions read from a followed folder when no chat is known to have saved them.
const FOLLOWED = /^work-folder-\d+$/;
export const FOLDER = 'Versions from a folder';
// cut0's own work that takes long and that somebody waits for (ingest/scheduler.mjs pictures()): `clips` how many
// are left, `rest` whether each of them had its first turn, so that some of its pictures can be searched, `finding` whether a folder is still gone through, `waits` why it does not go on now, `slow` whether other programs leave it little of this Mac.
export const OWN = 'cut0';
const WAITS = {
  memory: (n) => `${n} to be measured: this Mac is short of memory now`,
  limit: (n) => `${n} to be measured: this Mac is busier than the limit you gave cut0`,
};
export function ownWork(p) {
  if (!p) return null;
  const clips = p.clips ? `${p.clips} new ${p.clips === 1 ? 'clip' : 'clips'}` : 'New clips';
  if (p.waits) return `${WAITS[p.waits](`${clips} ${p.clips === 1 ? 'waits' : 'wait'}`)}. It goes on by itself.`;
  const slow = p.slow ? ' It takes longer: other programs use nearly all of this Mac now.' : '';
  if (!p.clips) return `Finds the clips in a new folder, then reads them in.${slow}`;
  return `${p.first ? `Reads in ${clips}, then measures picture and sound, so that they can be searched.` : `Measures picture and sound for ${p.rest ? 'the rest of ' : ''}${clips}, so that they can be searched.`}${p.finding ? ' More may come: it still goes through a folder.' : ''}${slow}`;
}
const ASK = /^(?:(?:sp|[a-z])(\d{1,15})(?:-\d+)?|run-[a-z0-9-]{1,80})$/;
const json = (s) => { try { return s == null ? null : JSON.parse(s); } catch { return null; } };
const words = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const list = (xs) => xs.map(() => '?').join(', ');

// The first sentence of what an agent wrote of itself, on one line.
export function sentenceOf(text) {
  const t = words(singleLine(words(text) ?? '', 4000));
  if (!t) return null;
  const one = /^.*?[.!?](?=\s+[\p{Lu}\p{N}"“])/u.exec(t)?.[0] ?? t;
  if (one.length <= SENTENCE_MOST) return one;
  const at = one.lastIndexOf(' ', SENTENCE_MOST - 1);
  return `${one.slice(0, at > 0 ? at : SENTENCE_MOST - 1).replace(/[\s,;:.-]+$/, '')}…`;
}

// When the day began on this Mac, as a time.
export const dayBegan = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };

// titleOf(lane): the own title of the Claude Code session with this lane, or null. began(ms): when the
// day of a time began. called(project): what the chats are called by their program ({ lane: name },
// setup/offers.mjs), as the story read gives it to the screen. pictures(project): cut0's own work on the
// pictures of new clips (ingest/scheduler.mjs), or null.
export function createAgentWork({ store, titleOf = () => null, called = () => ({}), pictures = () => null, now = () => Date.now(), began = dayBegan }) {
  const { db } = store;
  // `+`: the day's calls are gone through by their time, not every call the film ever had.
  const q = {
    calls: db.prepare('SELECT lane, max(time) AS last FROM calls WHERE time >= ? AND +project = ? AND lane IS NOT NULL GROUP BY lane'),
    lastCallTool: db.prepare('SELECT tool, time FROM calls WHERE time >= ? AND +project = ? AND lane = ? ORDER BY id DESC LIMIT 1'),
    recent: db.prepare('SELECT DISTINCT project, lane FROM calls WHERE time >= ? AND project IS NOT NULL AND lane IS NOT NULL'),
    lastCall: db.prepare('SELECT time FROM calls WHERE lane = ? ORDER BY id DESC LIMIT 1'),
    links: db.prepare('SELECT DISTINCT c.lane AS a, o.lane AS b FROM call_links l JOIN calls c ON c.id = l.call JOIN calls o ON o.id = l.other WHERE c.lane IS NOT NULL AND o.lane IS NOT NULL'),
    newestLink: db.prepare('SELECT max(call) AS call FROM call_links'),
    // The session's side of the call that made a record.
    through: db.prepare(`SELECT o.lane FROM call_records r JOIN call_links l ON l.call = r.call JOIN calls o ON o.id = l.other
      WHERE r.record = ? AND r.change IN ('created', 'changed') AND o.lane IS NOT NULL ORDER BY r.call LIMIT 1`),
    title: db.prepare("SELECT title FROM role_joins WHERE lane = ? AND title IS NOT NULL AND title <> '' ORDER BY event DESC LIMIT 1"),
    role: db.prepare('SELECT name FROM role_joins WHERE lane = ? ORDER BY event DESC LIMIT 1'),
    // A session's title as its helpers' joins give it: their lanes are the session's, a dot, then their own.
    team: db.prepare("SELECT team_title AS title FROM role_joins WHERE lane > ? AND lane < ? AND team_title IS NOT NULL AND team_title <> '' ORDER BY event DESC LIMIT 1"),
    event: db.prepare('SELECT id, time, ref, actor, actor_type AS type FROM events WHERE id = ?'),
    // Each by itself: asked for both at once, SQLite reads the whole log.
    ends: db.prepare('SELECT (SELECT min(id) FROM events) AS a, (SELECT max(id) FROM events) AS b'),
    from: db.prepare('SELECT id, time FROM events WHERE id >= ? ORDER BY id LIMIT 1'),
    // Kind by kind: what agents make is little among all that was found in the clips since.
    made: db.prepare(`SELECT id, time, kind, ref, actor, payload FROM events INDEXED BY events_kind WHERE project = ? AND class <> 'N' AND id >= ? AND actor_type = 'agent' AND kind IN (${list(MAKES)}) ORDER BY id DESC`),
    notes: db.prepare(`SELECT actor, count(*) AS n FROM events INDEXED BY events_kind WHERE project = ? AND class <> 'N' AND id >= ? AND actor_type = 'agent' AND kind IN (${list(NOTES)}) GROUP BY actor`),
    read: db.prepare(`SELECT DISTINCT c.lane, r.record FROM calls c JOIN call_records r ON r.call = c.id WHERE c.time >= ? AND +c.project = ? AND c.lane IS NOT NULL AND r.change = 'read' AND r.record GLOB '${CLIP}'`),
    makers: db.prepare(`SELECT actor AS lane FROM events INDEXED BY events_kind WHERE project = ? AND class <> 'N' AND id > ? AND actor_type = 'agent' AND kind IN (${list([...MAKES, ...NOTES])}) GROUP BY actor ORDER BY min(id)`), // in the order they came
    heldBy: db.prepare('SELECT held_by AS lane FROM branch_states WHERE branch = ? AND held IS NOT NULL'),
  };

  // The first event of the day: events are in the order of their time.
  function firstOf(since) {
    const { a, b } = q.ends.get();
    if (a == null) return 0;
    let [lo, hi] = [a, b + 1];
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      const row = q.from.get(mid);
      if (!row || row.time >= since) hi = mid; else lo = row.id + 1;
    }
    return lo;
  }

  // ---------- which lanes are one chat ----------

  // Each pair of a lane at the door and a session's lane that the log ties, read again when there is a new tie.
  let ties = { call: undefined, pairs: [] };
  function pairs() {
    const call = q.newestLink.get()?.call ?? null;
    if (ties.call !== call) ties = { call, pairs: q.links.all() };
    return ties.pairs;
  }
  const sessionOf = (lane) => (lane.startsWith(CC) ? lane.slice(0, `${lane}.`.indexOf('.', CC.length)) : null);

  function grouping(project) {
    const programs = called(project);
    const trees = treesOf(store);
    const headOf = (lane) => sessionOf(lane) ?? trees.headOf(lane);
    // The sessions each key calls from, newest tie last, and the keys of each session; and the helper
    // that a key is, where only a helper of a session calls with it.
    const sessions = new Map();
    const keys = new Map();
    const own = new Set();
    const helper = new Map();
    for (const { a, b } of pairs()) {
      const [door, ext] = a.startsWith(CC) ? [b, a] : [a, b];
      const s = sessionOf(ext);
      if (!s || door.startsWith(CC)) continue;
      const k = trees.headOf(door);
      if (!sessions.has(k)) sessions.set(k, new Set());
      sessions.get(k).add(s);
      if (!keys.has(s)) keys.set(s, new Set());
      keys.get(s).add(k);
      if (ext === s && door === k) own.add(`${s} ${k}`);
      if (ext !== s) helper.set(door, ext);
    }
    return {
      trees, helper,
      // The chat a lane is in; `record` settles it for a key that several sessions call with.
      chatOf(lane, record = null) {
        const head = headOf(lane);
        const of = [...(sessions.get(head) ?? [])];
        if (of.length < 2) return of[0] ?? head;
        const through = record ? q.through.get(record)?.lane : null;
        return (through && sessionOf(through)) ?? head;
      },
      // A chat's name, the one the film and Settings have for it: the title of its work, else its program
      // or the number of its key; one that has no key of its own goes by the session's own title.
      nameOf(chat) {
        if (FOLLOWED.test(chat)) return FOLDER;
        const s = chat.startsWith(CC) ? chat : null;
        const mine = s ? [...(keys.get(s) ?? [])].filter((k) => sessions.get(k).size === 1) : [chat];
        const direct = mine.filter((k) => own.has(`${s} ${k}`));
        const key = mine.length === 1 ? mine[0] : direct.length === 1 ? direct[0] : null;
        const session = s ? words(titleOf(s)) ?? words(q.team.get(`${s}.`, `${s}/`)?.title) : null;
        const title = key ? words(q.title.get(key)?.title) ?? words(programs[key]) ?? (/^chat-\d+$/.test(key) ? null : session) : session;
        const role = key ? words(q.role.get(key)?.name) : null;
        return chatName({ lane: key ?? chat, title, role: role && role !== key ? role : null });
      },
    };
  }

  // ---------- one film ----------

  function madeOf(project, e) {
    const p = json(e.payload) ?? {};
    const sceneOf = (x) => { const id = words(x); return id ? { scene: id, place: store.sceneRow(project, id)?.name ?? null } : { scene: null, place: null }; };
    const one = (kind, id, scene, text) => ({ kind, id, time: e.time, ...sceneOf(scene), text: words(singleLine(words(text) ?? '', 300)) });
    const branchScene = (id) => store.getBranch(id)?.scene ?? null;
    if (e.kind === 'branch') return [one('version', e.ref, p.scene, p.label), ...(p.held ? [one('question', e.ref, p.scene, p.held)] : [])];
    if (e.kind === 'version_state') return p.held ? [one('question', p.branch ?? e.ref, branchScene(p.branch ?? e.ref), p.held)] : [];
    if (takesBack(p)) return [];
    if (e.kind === 'decision') return [one('question', e.ref, p.scene, p.question)];
    if (e.kind === 'post') return [one(p.kind === 'decision' ? 'question' : 'post', e.ref, p.scene ?? p.where?.scene, p.detail?.question ?? p.title)];
    if (e.kind === 'scene_proposal') return [one('change', e.ref, p.scene ?? p.parent, null)];
    if (e.kind === 'check_proposal') return [one('rule', e.ref, null, MEASURES[p.measure]?.says(p.condition ?? {}) ?? null)];
    if (e.kind === 'lift_proposal') return [one('rule', e.ref, null, null)];
    return [one('file', e.ref, p.scene, p.name)];
  }

  // What a chat says it works on, in its own words, the newest first.
  function doingOf(c, since, lastOf) {
    const said = [];
    for (const lane of c.lanes) {
      const cp = store.lastCheckpoint(lane);
      if (cp && cp.time >= since) said.push({ text: sentenceOf(c.working ? words(cp.next) ?? cp.done : words(cp.done) ?? cp.next), time: cp.time });
    }
    if (c.working && c.id.startsWith(CC)) {
      const plan = foldPlan(store.activity.planRows(c.id));
      const step = plan?.items?.find((x) => x.status === 'in_progress');
      if (step?.text && plan.time >= since) said.push({ text: sentenceOf(step.active ?? step.text), time: plan.time });
    }
    const hit = said.filter((x) => x.text).sort((a, b) => b.time.localeCompare(a.time))[0];
    if (hit || !c.working) return hit ?? null;
    for (const [lane, time] of [...c.helping].map((l) => [l, lastOf(l) ?? '']).sort((a, b) => b[1].localeCompare(a[1]))) {
      const text = sentenceOf(q.title.get(lane)?.title);
      if (text) return { text, time };
    }
    return null;
  }

  function view(project, asks) {
    const t = now();
    const since = new Date(began(t)).toISOString();
    const active = new Date(t - ACTIVE_MS).toISOString();
    const g = grouping(project);
    const chats = new Map();
    const last = new Map();
    const chat = (id) => {
      let c = chats.get(id);
      if (!c) chats.set(id, c = { id, lanes: new Set(), last: null, working: false, helpers: new Set(), helping: new Set(), made: [], clips: new Set(), notes: 0 });
      return c;
    };
    const put = (lane, time, record = null) => {
      const c = chat(g.chatOf(lane, record));
      c.lanes.add(lane);
      if (time && time > (c.last ?? '')) c.last = time;
      return c;
    };
    const saw = (lane, time) => { if (time > (last.get(lane) ?? '')) last.set(lane, time); };
    for (const r of q.calls.all(since, project)) { saw(r.lane, r.last); put(r.lane, r.last); }
    const lookingNow = allLooking(store, project, { now: () => t });
    const lookingByLane = new Map();
    for (const w of lookingNow.values()) {
      saw(w.name, w.time);
      put(w.name, w.time);
      if (!lookingByLane.has(w.name) || w.time > lookingByLane.get(w.name)) lookingByLane.set(w.name, w.time);
    }
    let scenes = null;
    const sceneProgress = () => {
      if (scenes === null) {
        try {
          const { happenings } = readHappenings(store, project, OWNER_READER);
          scenes = { done: happenings.filter(lookedAt).length, total: happenings.length };
        } catch { scenes = { done: 0, total: 0 }; }
      }
      return scenes;
    };
    const sceneWord = (n) => (n === 1 ? 'scene' : 'scenes');
    // A call in flight is a step that goes on now.
    const busy = new Set();
    for (const r of store.activity.running()) {
      if (r.project !== project) continue;
      const at = r.since && r.since < since ? since : r.since ?? new Date(t).toISOString();
      busy.add(r.lane);
      saw(r.lane, at);
      put(r.lane, at);
    }
    const first = firstOf(since);
    for (const e of q.made.all(project, first, ...MAKES)) {
      if (e.time < since) continue;
      const made = madeOf(project, e);
      if (made.length) put(e.actor, e.time, e.ref).made.push(...made);
    }
    for (const r of q.notes.all(project, first, ...NOTES)) put(r.actor, null).notes += r.n;
    for (const r of q.read.all(since, project)) put(r.lane, null).clips.add(r.record);
    const asked = {};
    for (const id of asks) {
      const n = ASK.exec(id)?.[1];
      const e = n ? q.event.get(Number(n)) : null;
      const made = e?.type === 'agent' && e.ref === id ? e.actor : null;
      const lane = id.startsWith('run-') ? id : (id.startsWith('b') ? q.heldBy.get(id)?.lane : null) ?? made;
      if (!lane || lane === 'owner') continue;
      const c = put(lane, null, id);
      c.last ??= q.lastCall.get(lane)?.time ?? e?.time ?? null;
      asked[id] = c.id;
    }
    const out = [];
    for (const c of chats.values()) {
      // Who helps: a session's own helpers, and the keys under its key; a key that one of those helpers
      // calls with is that helper.
      for (const lane of c.lanes) {
        const who = g.helper.get(lane) ?? lane;
        if (who === c.id || (who === lane && !lane.startsWith(CC) && g.trees.headOf(lane) === lane) || !last.has(lane)) continue;
        c.helpers.add(who);
        if (busy.has(lane) || last.get(lane) >= active) c.helping.add(who);
      }
      c.working = (!FOLLOWED.test(c.id) && (c.last ?? '') >= active) || [...c.lanes].some((l) => busy.has(l));
      const made = c.made.sort((a, b) => b.time.localeCompare(a.time));
      const counts = {};
      for (const x of made) counts[x.kind] = (counts[x.kind] ?? 0) + 1;
      let doing = doingOf(c, since, (l) => last.get(l));
      let progress = null;
      if (c.working) {
        const activeLook = [...c.lanes].map((l) => lookingByLane.get(l)).filter(Boolean).sort().at(-1) ?? null;
        let recentLook = null;
        if (!activeLook) {
          for (const lane of c.lanes) {
            const lc = q.lastCallTool.get(since, project, lane);
            if (lc && /(^|__)look_at_happenings$/.test(lc.tool ?? '') && (!recentLook || lc.time > recentLook)) recentLook = lc.time;
          }
        }
        if (activeLook || recentLook) {
          const sp = sceneProgress();
          if (sp.total > 0 && (activeLook || sp.done < sp.total)) {
            const text = sp.done < sp.total
              ? `Looks through your footage, ${sp.done} of ${sp.total} ${sceneWord(sp.total)}`
              : `Looked through all ${sp.total} ${sceneWord(sp.total)}`;
            const lookTime = activeLook ?? recentLook;
            if (activeLook || !doing || lookTime >= doing.time) doing = { text, time: lookTime };
            progress = sp;
          }
        }
      }
      out.push({
        id: c.id, keys: [...c.lanes], name: g.nameOf(c.id), working: c.working, since: c.working ? stretchOf([...c.lanes], since, c.last, t) : null, last: c.last,
        helpers: { today: c.helpers.size, working: c.helping.size }, doing, ...(progress ? { progress } : {}),
        made: made.slice(0, MADE_MOST), counts, read: c.clips.size, notes: c.notes,
      });
    }
    out.sort((a, b) => b.working - a.working || String(b.last ?? '').localeCompare(String(a.last ?? '')) || a.id.localeCompare(b.id));
    const own = pictures(project);
    if (own) {
      const at = new Date(t).toISOString();
      out.push({
        id: OWN, name: OWN, working: true, ...(own.waits ? { waits: true } : {}), since: own.since, last: at, helpers: { today: 0, working: 0 },
        doing: { text: ownWork(own), time: at }, made: [], counts: {}, read: 0, notes: 0,
      });
    }
    return { project, time: new Date(t).toISOString(), since, chats: out, asked };
  }

  // How many chats work on each film now, as `view` counts them: { film: n }, from the last ten minutes alone.
  function working() {
    const active = new Date(now() - ACTIVE_MS).toISOString();
    const at = new Map();
    const put = (project, lane) => { if (project && lane && !FOLLOWED.test(lane)) at.set(project, (at.get(project) ?? new Set()).add(lane)); };
    for (const r of q.recent.all(active)) put(r.project, r.lane);
    for (const r of store.activity.running()) put(r.project, r.lane);
    return new Map([...at].map(([project, lanes]) => { const g = grouping(project); return [project, new Set([...lanes].map((l) => g.chatOf(l))).size]; }));
  }

  // When the stretch of work that goes on now began: back from its newest step to the first pause.
  function stretchOf(lanes, since, newest, t) {
    let at = Math.min(Date.parse(newest) || t, t);
    for (const r of db.prepare(`SELECT time FROM calls WHERE time >= ? AND +lane IN (${list(lanes)}) ORDER BY time DESC`).iterate(since, ...lanes)) {
      const x = Date.parse(r.time);
      if (at - x > ACTIVE_MS) break;
      if (x < at) at = x;
    }
    return new Date(at).toISOString();
  }

  // The lanes that made something in a film so far, read on from the last event read.
  const makers = new Map();
  function makersOf(project) {
    const had = makers.get(project) ?? { id: 0, lanes: new Set() };
    makers.set(project, had);
    const newest = q.ends.get()?.b ?? 0;
    if (newest > had.id) { for (const r of q.makers.all(project, had.id, ...MAKES, ...NOTES)) had.lanes.add(r.lane); had.id = newest; }
    return had.lanes;
  }

  function namesIn(project) {
    const g = grouping(project);
    return (lane, record = null) => g.nameOf(g.chatOf(lane, record));
  }

  return {
    view,
    working,
    // The name of the chat a lane is in, the one every view has for it: (lane, record) => name. `record`
    // settles whose it is where several sessions call with one key.
    namesIn,
    // The same for the film itself: { lane: name }, for each lane that made something in it. One no name is
    // known for is left out and keeps its role's, and so is a followed folder, which is nobody.
    names(project) {
      const lanes = [...makersOf(project)].filter((lane) => !FOLLOWED.test(lane));
      const nameOf = lanes.length ? namesIn(project) : null;
      return Object.fromEntries(lanes.map((lane) => [lane, nameOf(lane)]).filter(([, name]) => name !== UNTITLED));
    },
    route(p, query) {
      if (p !== '/api/board/agent-work') return undefined;
      const project = checkProjectId(query.get('project'), 'project');
      store.needProject(project);
      const asks = (query.get('asks') ?? '').split(',').filter(Boolean);
      if (asks.length > ASKS_MOST || asks.some((x) => !ASK.test(x))) throw new Refusal({ field: 'asks', fix: `asks is at most ${ASKS_MOST} ids with commas, as the film's own reads give them.` });
      return view(project, [...new Set(asks)]);
    },
  };
}
