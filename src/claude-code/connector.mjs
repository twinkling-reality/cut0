// The Claude Code connector: the tool calls of Claude Code sessions, from their transcripts, in the
// activity log as external lanes, so the owner sees what those agents did beside the calls made
// through cut0's door.
//
// Read only, and off by default. Nothing is read until the owner turns a folder on (an owner event,
// see settings.mjs): a folder of ~/.claude/projects, which holds one transcript per session
// (<session>.jsonl) and its subagents' (<session>/subagents/agent-<id>.jsonl). Once a folder is on,
// each session written to in the day before it was first turned on, or at any time after, is
// followed from its start as it grows. Off means off: what a transcript says it wrote while its
// folder was off is never read into the log, also once the folder is on again. Files are opened for
// reading only; nothing under the projects folder is ever written. The folders Claude Code keeps for
// cut0's own data folder (where cut0 runs agents itself, whose own stream is the record of their
// runs), and any working folder named with skipWorkingFolder, are never read.
//
// Each tool call becomes one row when its result is seen: the session's lane
// (claude-code:<first 8 of the session id>, and .<agent> for a subagent), the tool, its input with
// secrets and paths taken out and file contents, prompts and long text as sizes and SHA-256 hashes,
// the output's size and hash, how it ended (an exit code, declined, interrupted), its time and
// duration, the model, its turn, who made it (the session as its team, and a subagent's id, type,
// description, model, spawn depth and whether it finished as its agent, from the subagent's
// meta.json when there is one, else from its parent's call), and the plain line: the step's own
// short words for itself (a Bash description, an action_summary) when it has them, else the
// template of activity-lines.mjs.
// With heard on for a folder (an owner switch, off by default), what the person typed in its main
// sessions is kept as heard records (heard.mjs), from each session's start: typed text only, never
// a subagent's prompt, the agent's text or a tool result. With heard off nothing of a prompt is kept.
// A subagent joins as its role (roles.mjs) the first time one of its calls is kept: its type, else
// its description, with the description as the title of its work and the session as its team.
// With full text on for a session, text is kept instead of its hash, still with secrets and paths
// taken out. A task list's words (TodoWrite, update_plan) are kept as text when short
// (redact.mjs, redactInput), so the owner reads what each item is. The prompts,
// the agent's own text and its thinking are never read into the log. A call to cut0's own tools is
// linked to the door's row of the same call. Calls still waiting for their result are shown as
// running in the activity log's "now" view, and its watchers are told when they change.
//
// What the connector has read (offsets, calls still waiting for a result, the subagents it knows)
// is kept in the data folder, so a restart goes on where it stopped; each call is kept once, by its
// tool call id. After an older backup was put in the place of the database, that file does not fit it
// (../read-marks.mjs): the transcripts are read again from their start, what is not kept is kept, and
// what the owner had turned off or dropped is left out again (left-out.mjs). A file from a cut0 before
// those marks has no list of that: it is gone on with where it stopped, and typed words of its time
// that the database does not hold stay out, whatever file they are found in.
//
// Where a folder is on this Mac (places.mjs) is learned the same way and kept in the same state: the
// newest cwd on the lines of a folder that is on, when its dashed form is the folder's name. It is
// class N and in no read: the folders read says only whether one is known (has_path).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Refusal, checkProjectId } from '../refusal.mjs';
import { lineFor, stepLine, callLine, splitTool, word } from '../activity-lines.mjs';
import { redactInput, redactText, textField, textHash } from '../redact.mjs';
import { parseLine, itemsOf, outputOf, endingOf, titleOfRecord, usageOfRecord, typedOf } from './transcript.mjs';
import { readNew, READ_MAX } from './tail.mjs';
import { SOURCE, FOLDER, SESSION, readSwitches, whileOff, whileHeardOff } from './settings.mjs';
import { keepHeard, lineKey, heardDraft, heardBoard, heardCount, hasHeard, heardPlaces } from './heard.mjs';
import { agrees, SLACK_MS } from './link.mjs';
import { folderNameOf, placeFor } from './places.mjs';
import { leftOut } from './left-out.mjs';
import { diskFull } from '../sqlite-safe.mjs';
import { marksOf, signedText, whole } from '../read-marks.mjs';
import { day } from '../local-time.mjs';

export { folderNameOf };

export const defaultRoot = (env = process.env) => (typeof env?.CLAUDE_CONFIG_DIR === 'string' && env.CLAUDE_CONFIG_DIR.trim()
  ? path.join(path.resolve(env.CLAUDE_CONFIG_DIR.trim()), 'projects')
  : path.join(os.homedir(), '.claude', 'projects'));
export const EVERY_MS = 2000;
// A folder turned on is read back this far: the sessions written to in the day before.
export const LOOKBACK_MS = 24 * 3600 * 1000;
// A call with no result after this long is kept as "no result seen".
export const STALE_MS = 6 * 3600 * 1000;
// A call this old is not shown as running: a command ends long before, and a chat closed in the middle
// of one never gives its result. A chat that only waits for its helpers is shown by their calls.
export const RUNNING_MS = 2 * 3600 * 1000;
// The owner's stream sends the sessions with a step this recent, at most this many.
export const FOLLOWED_MS = 3600 * 1000;
const FOLLOWED_MAX = 8;
const TICK_BYTES = 8 * 1024 * 1024;
const BUSY_BYTES = 512 * 1024;
const PENDING_MAX = 2000;
const TASKS_MAX = 200;
const KNOWN_MAX = 5000;
const PLACES_MAX = 500;
const META_MAX = 64 * 1024;
const VIA = 'claude-code';
const SESSION_FILE = /^([A-Za-z0-9][A-Za-z0-9_-]{7,127})\.jsonl$/;
const AGENT_FILE = /^agent-([A-Za-z0-9_-]{1,128})\.jsonl$/;
const TASK_TOOLS = new Set(['Agent', 'Task']);
const short = (v) => String(v).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8);
const iso = (ms) => new Date(ms).toISOString();

// The lane of a session, or of one of its subagents.
export const laneOf = (session, agent = null) => `claude-code:${short(session) || 'session'}${agent ? `.${short(agent) || 'agent'}` : ''}`;
export const keyOf = (toolUseId) => `${VIA}:${toolUseId}`;

// A session's task list as it stands after its task-list calls (rows as planRows gives them,
// oldest first): a full list (TodoWrite's todos, update_plan's items) replaces it; then update_plan's
// done (1-based) completes those items, start (1-based) starts one, and advance completes the one in
// progress and starts the next pending. A call that failed changes nothing. Each item's text is null
// where its words were withheld (rows kept before the words were kept, or words too long).
export function foldPlan(rows) {
  let plan = null;
  const at = (n) => (Number.isInteger(n) && n >= 1 ? plan.items[n - 1] : undefined);
  const text = (v) => (typeof v === 'string' ? v : null);
  for (const r of rows) {
    if (r.status >= 400) continue;
    const a = r.args && typeof r.args === 'object' && !Array.isArray(r.args) ? r.args : {};
    const list = r.tool === 'TodoWrite' ? a.todos : a.items;
    let changed = false;
    if (Array.isArray(list)) {
      plan = {
        time: r.time, intro: r.tool === 'TodoWrite' ? null : text(a.intro),
        items: list.filter((x) => x && typeof x === 'object' && !Array.isArray(x) && x.withheld !== 'items').map((x) => ({
          text: text(x.content), status: word(x.status) || null, ...(typeof x.activeForm === 'string' ? { active: x.activeForm } : {}),
        })),
      };
      changed = true;
    }
    if (!plan) continue;
    for (const n of Array.isArray(a.done) ? a.done : []) { const it = at(n); if (it) { it.status = 'completed'; changed = true; } }
    const started = at(a.start);
    if (started) { started.status = 'in_progress'; changed = true; }
    if (a.advance === true) {
      const i = plan.items.findIndex((x) => x.status === 'in_progress');
      if (i >= 0) plan.items[i].status = 'completed';
      const pending = (x) => x.status === 'pending';
      const next = plan.items.findIndex((x, j) => j > i && pending(x));
      const j = next >= 0 ? next : plan.items.findIndex(pending);
      if (j >= 0) plan.items[j].status = 'in_progress';
      changed ||= i >= 0 || j >= 0;
    }
    if (changed) plan.time = r.time;
  }
  return plan;
}

function writeFile(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
}
// Of two counts of the same chat, the higher one.
const tokens = (u) => (u ? (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_read_tokens ?? 0) : -1);
const mostOf = (a, b) => (tokens(b) > tokens(a) ? b : a) ?? {};
const callsOf = (f) => Math.max(f?.calls ?? 0, f?.had ?? 0);
const fresh = () => ({
  v: 1, files: {}, pending: {}, tasks: {}, agents: {}, prompts: {}, metas: {}, titles: {}, usage: {}, heard: {}, places: {},
  stats: { lines: 0, not_json: 0, calls: 0, orphans: 0, skipped_lines: 0, restarts: 0, no_result: 0, while_off: 0, linked: 0, errors: 0, heard: 0, heard_while_off: 0 },
});

export function createClaudeCode({
  store, dataDir, root = defaultRoot(), log = () => {}, everyMs = EVERY_MS, lookbackMs = LOOKBACK_MS, staleMs = STALE_MS,
  tickBytes = TICK_BYTES, loadLimit = 12, now = () => Date.now(), skipDirs = [],
}) {
  const dir = path.join(dataDir, 'claude-code');
  const stateFile = path.join(dir, 'state.json');
  const switches = { folders: new Map(), sessions: new Map(), last: 0 };
  let left;
  const marks = marksOf(store.db, 'claude-code');
  let state = load();
  // Whether the last look read every followed transcript to its end, for calls and for typed words.
  let caughtUp = false;
  let wordsUp = false;
  // The owner's drops and corrections of heard records.
  store.ownerOp?.('heard', (input, request) => heardDraft(store.db, input, request));
  let dirty = false;
  let timer = null;
  let key = null;
  let lastTick = null;
  // The calls in flight as the activity log's watchers last heard of them.
  let lastShown = null;

  // What was read, and what to leave out of it (left-out.mjs). A state that is not of this database
  // (read-marks.mjs) says nothing of what is kept here: every transcript is read again from its
  // start. Only what it says of the files themselves goes on, and what the owner had off or dropped.
  // One a cut0 without those marks wrote last is gone on with as that cut0 would have. Its calls are
  // read again only when the log was set back under it, and what it left out stays out by left-out.mjs.
  function load() {
    let s = null;
    try { s = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { /* none yet, or unreadable: start over; calls kept before are not kept twice */ }
    if (!(s?.v === 1 && s.files && s.pending)) s = null;
    const object = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? o : {});
    const fits = s !== null && marks.fits(s.mark);
    const at = iso(now());
    const lost = store.lostSpan?.() ?? null;
    if (s === null) { left = leftOut(store.db, null, { at, lost }); return fresh(); }
    const known = { ...fresh(), ...s, places: object(s.places), stats: { ...fresh().stats, ...s.stats } };
    if (whole(s) && fits) { left = leftOut(store.db, s.out); return known; }
    if (whole(s)) {
      left = leftOut(store.db, s.out, { at, lost });
      return { ...fresh(), places: known.places, titles: object(s.titles), metas: object(s.metas), agents: object(s.agents), prompts: object(s.prompts), ...(left.mine ? fromStart(s) : {}) };
    }
    // More than the database ever held, or a mark it does not know: it was set back under that cut0,
    // and nothing says when.
    const calls = store.activity.externalCount(keyOf(''));
    const words = heardCount(store.db);
    const gone = Math.max(0, known.stats.heard - words);
    const back = known.stats.calls > calls || gone > 0 || (typeof s.mark === 'string' && !fits) || (lost !== null && !s.out);
    const until = back ? at : iso(fs.statSync(stateFile).mtimeMs);
    const heard = heardPlaces(store.db);
    const followed = Object.keys(object(s.heard)).map((k) => [k.slice(0, k.indexOf('/')), k.slice(k.indexOf('/') + 1).replace(/\.jsonl$/, '')]);
    left = leftOut(store.db, s.out, {
      at: until, lost,
      older: { until, folders: new Set([...followed.map(([name]) => name), ...heard.map((h) => h.folder).filter(Boolean)]), sessions: new Set([...followed.map(([, id]) => id), ...heard.map((h) => h.session)]) },
    });
    Object.assign(known.stats, { calls, heard: words });
    known.left = gone ? { words: gone, from: null, to: null, told: false } : null;
    // With the log as that cut0 kept it, what stands in a chat past the place it had come to was never
    // read, so it was never left out either, whatever time it says (hear).
    known.ahead = !back;
    known.heard = Object.fromEntries(Object.entries(object(s.heard)).map(([k, { past: _, ...f }]) => [k, { ...f, ...(back ? {} : { past: 'all' }) }]));
    return back ? { ...known, ...fromStart(s) } : known;
  }
  // The same transcripts, to be read from their start. What was counted of each stays its least count,
  // so that none falls when its file is gone or its folder is off.
  function fromStart(s) {
    const files = {};
    for (const [k, f] of Object.entries(s.files)) files[k] = { folder: f.folder, rel: f.rel, session: f.session, agent: f.agent, calls: 0, had: callsOf(f) };
    const was = {};
    for (const lane of new Set([...Object.keys(s.was ?? {}), ...Object.keys(s.usage ?? {})])) {
      const { msgs: _, ...u } = mostOf(s.usage?.[lane], s.was?.[lane]);
      was[lane] = u;
    }
    return { files, usage: {}, was };
  }
  // What is known of subagents is kept for the newest ones only.
  const newest = (o, n) => (Object.keys(o).length > n ? Object.fromEntries(Object.entries(o).slice(-n)) : o);
  function save() {
    if (!dirty) return;
    state.agents = newest(state.agents, KNOWN_MAX);
    state.prompts = newest(state.prompts, KNOWN_MAX);
    state.metas = newest(state.metas, KNOWN_MAX);
    state.titles = newest(state.titles, KNOWN_MAX);
    state.usage = newest(state.usage, KNOWN_MAX);
    if (state.was) state.was = newest(state.was, KNOWN_MAX);
    state.tasks = newest(state.tasks, KNOWN_MAX / 10);
    state.places = newest(state.places, PLACES_MAX);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    state.out = left.note(switches);
    marks.write((mark) => writeFile(stateFile, signedText({ ...state, mark })));
    dirty = false;
  }
  // The key of the path tags: made at first use, kept in the data folder (mode 600).
  function tagKey() {
    if (key) return key;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const f = path.join(dir, 'tag.key');
    try {
      key = Buffer.from(fs.readFileSync(f, 'utf8').trim(), 'hex');
      if (key.length !== 32) throw new Error('short key');
    } catch {
      key = crypto.randomBytes(32);
      writeFile(f, `${key.toString('hex')}\n`);
    }
    return key;
  }

  // ---------- folders never read ----------

  const skipNames = new Set();
  const skipUnder = new Set();
  // A working folder whose Claude Code sessions are never read (and, with under, every folder in it).
  function skipWorkingFolder(workDir, { under = false } = {}) {
    const forms = new Set([path.resolve(String(workDir))]);
    try { forms.add(fs.realpathSync(String(workDir))); } catch { /* not there yet */ }
    for (const f of forms) {
      skipNames.add(folderNameOf(f));
      if (under) skipUnder.add(`${folderNameOf(f)}-`);
    }
  }
  const skipped = (name) => skipNames.has(name) || [...skipUnder].some((p) => name.startsWith(p));
  skipWorkingFolder(dataDir, { under: true });
  for (const d of [].concat(skipDirs)) skipWorkingFolder(d);

  const realRoot = () => { try { return fs.realpathSync(root); } catch { return null; } };
  // A folder by name, only when it is a real folder right inside the projects folder.
  function folderPath(real, name) {
    if (!real || typeof name !== 'string' || !FOLDER.test(name) || name.startsWith('.')) return null;
    const p = path.join(real, name);
    try {
      const st = fs.lstatSync(p);
      return st.isDirectory() ? p : null;
    } catch { return null; }
  }
  // The transcripts in a folder: each session's, then each subagent's.
  function transcripts(folderDir) {
    const out = [];
    let entries;
    try { entries = fs.readdirSync(folderDir, { withFileTypes: true }); } catch { return out; }
    const sessions = [];
    const subagents = [];
    for (const e of entries) {
      const m = e.isFile() ? SESSION_FILE.exec(e.name) : null;
      if (m) sessions.push({ rel: e.name, session: m[1], agent: null });
    }
    for (const e of entries) {
      if (!e.isDirectory() || !SESSION.test(e.name)) continue;
      const subDir = path.join(folderDir, e.name, 'subagents');
      let st;
      try { st = fs.lstatSync(subDir); } catch { continue; }
      if (!st.isDirectory()) continue;
      let subs = [];
      try { subs = fs.readdirSync(subDir, { withFileTypes: true }); } catch { continue; }
      for (const s of subs) {
        const m = s.isFile() ? AGENT_FILE.exec(s.name) : null;
        if (m) subagents.push({ rel: `${e.name}/subagents/${s.name}`, session: e.name, agent: m[1] });
      }
    }
    const byRel = (a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0);
    return [...sessions.sort(byRel), ...subagents.sort(byRel)];
  }

  // ---------- where a folder is ----------

  // A folder's working folder, from the cwd Claude Code writes on a line of one of its sessions:
  // the newest one seen is kept, and only one whose dashed form is the folder's name (a session
  // that moved into another folder does not move the folder). A line with no time cannot be placed
  // against the switches or called the newest, and a line written while the folder was off is
  // never read: neither teaches anything. Called only for the lines of a folder that is on.
  function learnPlace(name, folder, o) {
    const cwd = placeFor(name, o?.cwd);
    if (!cwd) return;
    const t = typeof o.timestamp === 'string' ? Date.parse(o.timestamp) : NaN;
    if (!Number.isFinite(t)) return;
    const time = iso(t);
    if (whileOff(folder, time) || left.off(name, time)) return;
    const had = Object.hasOwn(state.places, name) ? state.places[name] : null;
    if (had && typeof had.time === 'string' && had.time > time) return;
    if (had?.cwd === cwd && had.time === time) return;
    // Put last, so that the newest ones are the ones kept.
    delete state.places[name];
    state.places[name] = { cwd, time };
    dirty = true;
  }
  // The place kept for a folder, or null: for cut0's own use, never part of a read.
  const placeOf = (name) => (typeof name === 'string' && Object.hasOwn(state.places, name) ? placeFor(name, state.places[name]?.cwd) : null);

  // ---------- who made a call ----------

  // A subagent: its id, and the type and description its parent's Agent or Task call gave it,
  // found by the subagent's id in the call's result, or by its first prompt being that call's.
  // What Claude Code writes beside a subagent's transcript says it best, when it is there.
  function agentOf(session, agent) {
    if (!agent) return null;
    const k = `${session}:${agent}`;
    let known = state.agents[k];
    if (!known && state.prompts[k]) {
      const t = (state.tasks[session] ?? []).find((x) => x.prompt === state.prompts[k]);
      if (t) { known = { type: t.type, description: t.description, call: t.id }; state.agents[k] = known; dirty = true; }
    }
    const meta = state.metas[k];
    const type = meta?.type ?? known?.type;
    const description = meta?.description ?? known?.description;
    return {
      id: agent, ...(type ? { type } : {}), ...(description ? { description } : {}),
      ...(meta?.model ? { model: meta.model } : {}), ...(Number.isInteger(meta?.spawn_depth) ? { spawn_depth: meta.spawn_depth } : {}),
      ...(typeof meta?.finished === 'boolean' ? { finished: meta.finished } : {}),
    };
  }

  // A subagent's agent-<id>.meta.json, beside its transcript: only its type, description, model,
  // spawn depth and whether it finished are taken, read again when the file changes. A link is
  // not followed; the .prefix.json beside it, and any prompt, are never read.
  function readMeta(folderDir, t) {
    if (!t.agent) return;
    const k = `${t.session}:${t.agent}`;
    let fd;
    try { fd = fs.openSync(path.join(folderDir, path.dirname(t.rel), `agent-${t.agent}.meta.json`), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK); } catch { return; }
    try {
      const st = fs.fstatSync(fd);
      const had = state.metas[k];
      if (!st.isFile() || st.size > META_MAX || (had && had.mtimeMs === st.mtimeMs && had.size === st.size)) return;
      const buf = Buffer.alloc(st.size);
      const n = fs.readSync(fd, buf, 0, st.size, 0);
      let o;
      try { o = JSON.parse(buf.subarray(0, n).toString('utf8')); } catch { o = null; }
      const finished = typeof o?.finished === 'boolean' ? o.finished : typeof o?.finished === 'string' && Number.isFinite(Date.parse(o.finished)) ? true : null;
      state.metas[k] = {
        mtimeMs: st.mtimeMs, size: st.size,
        type: word(o?.agentType) || null,
        description: typeof o?.description === 'string' ? redactText(o.description).slice(0, 120) || null : null,
        model: typeof o?.model === 'string' ? o.model.replace(/[^\w.:[\]-]/g, '').slice(0, 120) || null : null,
        spawn_depth: Number.isInteger(o?.spawnDepth) && o.spawnDepth >= 0 ? o.spawnDepth : null,
        finished,
      };
      dirty = true;
    } catch { /* unreadable: what the transcripts say stands */ } finally { fs.closeSync(fd); }
  }

  // ---------- turning lines into calls ----------

  // The door's row of the same call, if this is a call to cut0's tools: linked to the new row.
  function linkDoor(id, p, endTime) {
    if (!isDoorTool(p.tool)) return;
    const { tool } = splitTool(p.tool);
    const t0 = Date.parse(p.time);
    const t1 = Date.parse(endTime ?? '') || t0;
    if (!Number.isFinite(t0)) return;
    // Of the rows that agree, one whose client says it is Claude Code first, then the oldest.
    const fits = store.activity.doorCandidates({ tool, from: iso(t0 - SLACK_MS), to: iso(t1 + SLACK_MS) }).filter((c) => agrees(c.args, p.args));
    const hit = fits.find((c) => /claude/i.test(c.client?.name ?? '')) ?? fits[0];
    if (hit && store.activity.link(hit.id, id)) state.stats.linked++;
  }

  // A tool of cut0's own MCP server, as Claude Code names it (mcp__<server>__<tool>).
  const isDoorTool = (name) => { const { server } = splitTool(name); return server !== null && /cut0/i.test(server); };
  // A step's plain line: its own short words for itself when it has them; a call to cut0's tools
  // reads as the door's template says.
  const lineOf = (tool, args, outcome) => (isDoorTool(tool) ? lineFor(tool, args, outcome) : stepLine(tool, args, outcome));

  function joinAgent(p) {
    if (typeof store.joinRole !== 'function' || store.roleOfLane(p.lane)) return;
    const a = agentOf(p.session, p.agent);
    const role = a?.type ?? a?.description;
    if (!role) return;
    try {
      store.joinRole({
        role, lane: p.lane, source: 'claude-code', agent: p.agent, team: { id: p.session, title: null }, title: a.type ? a.description ?? null : null,
        project: p.project ?? null, cls: 'P', nameCls: a.type ? 'D' : 'P', at: p.time,
      });
    } catch (e) {
      state.stats.errors++;
      log(`claude-code: ${p.lane} did not join as its role: ${e.message}`);
    }
  }

  // A call that ended while the disk was full is kept at a later look: its line is not read again.
  function keep(p, ending, output) {
    try { return kept(p, ending, output); } catch (e) {
      if (!diskFull(e)) throw e;
      (state.late ??= []).push([p, ending, output]);
      dirty = true;
      return null;
    }
  }
  function kept(p, ending, output) {
    const t0 = Date.parse(p.time);
    const t1 = Date.parse(ending.time ?? '');
    const id = store.activity.external({
      key: keyOf(p.id), time: p.time ?? ending.time ?? iso(now()), lane: p.lane, via: VIA, tool: p.tool, project: p.project,
      args: p.args,
      result: { line: lineOf(p.tool, p.args, ending), turn: p.turn, team: p.session, agent: agentOf(p.session, p.agent), output, ...(isDoorTool(p.tool) ? { door: true } : {}) },
      status: ending.status, refusal: ending.status >= 400 ? { kind: ending.kind, ...(Number.isInteger(ending.exit) ? { exit: ending.exit } : {}) } : null,
      ms: Number.isFinite(t0) && Number.isFinite(t1) && t1 >= t0 ? t1 - t0 : 0,
      model: p.model, client: { name: 'claude-code', version: p.version ?? null }, cls: 'P',
    });
    if (id) {
      if (p.agent) joinAgent(p);
      state.stats.calls++;
      if (state.files[p.file]) state.files[p.file].calls = (state.files[p.file].calls ?? 0) + 1;
      linkDoor(id, p, ending.time);
    }
    dirty = true;
    return id;
  }

  function recordTitle(session, hit) {
    if (!hit?.title) return;
    const prev = state.titles[session];
    if (!prev || hit.explicit || !prev.explicit && !prev.title) {
      if (!prev || prev.title !== hit.title || prev.explicit !== hit.explicit) {
        state.titles[session] = { title: hit.title, explicit: !!hit.explicit };
        dirty = true;
      }
    }
  }

  function recordUsage(lane, u) {
    if (!u) return;
    let bucket = state.usage[lane];
    if (!bucket) {
      bucket = { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cost_usd: null, msgs: {} };
      state.usage[lane] = bucket;
    }
    const prev = u.msgId ? bucket.msgs?.[u.msgId] : null;
    const dIn = Math.max(0, u.input_tokens - (prev?.i ?? 0));
    const dOut = Math.max(0, u.output_tokens - (prev?.o ?? 0));
    const dCache = Math.max(0, u.cache_read_tokens - (prev?.c ?? 0));
    const dCost = u.cost_usd !== null ? Math.max(0, u.cost_usd - (prev?.u ?? 0)) : null;
    if (dIn || dOut || dCache || (dCost !== null && dCost > 0) || (u.cost_usd !== null && bucket.cost_usd === null)) {
      bucket.input_tokens += dIn;
      bucket.output_tokens += dOut;
      bucket.cache_read_tokens += dCache;
      if (dCost !== null) bucket.cost_usd = Math.round(((bucket.cost_usd ?? 0) + dCost) * 1e6) / 1e6;
      if (u.msgId) {
        bucket.msgs = bucket.msgs ?? {};
        bucket.msgs[u.msgId] = {
          i: Math.max(u.input_tokens, prev?.i ?? 0),
          o: Math.max(u.output_tokens, prev?.o ?? 0),
          c: Math.max(u.cache_read_tokens, prev?.c ?? 0),
          ...(u.cost_usd !== null ? { u: Math.max(u.cost_usd, prev?.u ?? 0) } : {}),
        };
        const keys = Object.keys(bucket.msgs);
        if (keys.length > 500) {
          for (const k of keys.slice(0, keys.length - 500)) delete bucket.msgs[k];
        }
      }
      dirty = true;
    }
  }

  // Scan the head of a main session transcript (up to 64 KiB, O_NOFOLLOW) if its title is not yet
  // recorded, so newly started or pre-existing sessions show a title immediately without waiting.
  function scanSessionHead(folderDir, session) {
    if (!folderDir || state.titles[session]?.explicit) return;
    let fd;
    try { fd = fs.openSync(path.join(folderDir, `${session}.jsonl`), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK); } catch { return; }
    try {
      const st = fs.fstatSync(fd);
      if (!st.isFile()) return;
      const n = Math.min(st.size, 64 * 1024);
      if (n <= 0) return;
      const buf = Buffer.allocUnsafe(n);
      const got = fs.readSync(fd, buf, 0, n, 0);
      const lines = buf.subarray(0, got).toString('utf8').split('\n');
      for (const line of lines) {
        if (!line.trim()) continue;
        const o = parseLine(line);
        if (!o) continue;
        const hit = titleOfRecord(o, { isSubagent: false });
        if (hit) {
          recordTitle(session, hit);
          if (hit.explicit) break;
        }
      }
    } catch { /* unreadable */ } finally { fs.closeSync(fd); }
  }

  function handle(text, file, fileKey, folder) {
    state.stats.lines++;
    const o = parseLine(text);
    if (!o) { state.stats.not_json++; return; }
    learnPlace(file.folder, folder, o);
    if (!file.agent) {
      const th = titleOfRecord(o, { isSubagent: false });
      if (th) recordTitle(file.session, th);
    }
    const u = usageOfRecord(o);
    if (u) {
      const uAgent = file.agent ?? (u.sidechain ? u.agent ?? 'sidechain' : null);
      recordUsage(laneOf(file.session, uAgent), u);
    }
    for (const it of itemsOf(o)) {
      const agent = file.agent ?? (it.sidechain ? it.agent ?? 'sidechain' : null);
      const lane = laneOf(file.session, agent);
      const off = whileOff(folder, it.time) || left.off(file.folder, it.time);
      if (it.kind === 'prompt') {
        file.turns = { ...file.turns, [lane]: (file.turns?.[lane] ?? 0) + 1 };
        // A subagent's first prompt: the hash that ties it to its parent's call.
        const k = `${file.session}:${agent}`;
        if (agent && it.sha256 && !state.prompts[k]) state.prompts[k] = it.sha256;
        dirty = true;
      } else if (it.kind === 'use') {
        if (off) { state.stats.while_off++; dirty = true; continue; }
        const had = store.activity.externalOf(keyOf(it.id));
        if (had) {
          // Kept before: it counts for the transcript it was made in, not for a copy of it.
          if (had.lane === lane) { file.calls = (file.calls ?? 0) + 1; dirty = true; }
          continue;
        }
        const full = switches.sessions.get(file.session)?.full_text === true && !left.textOff(file.session, it.time);
        const args = redactInput(it.name, it.input, { full, key: tagKey() });
        if (TASK_TOOLS.has(it.name)) {
          const list = state.tasks[file.session] ?? [];
          list.push({
            id: it.id, type: word(it.input?.subagent_type) || null, description: typeof it.input?.description === 'string' ? redactText(it.input.description).slice(0, 120) : null,
            prompt: typeof it.input?.prompt === 'string' ? textHash(it.input.prompt) : null,
          });
          state.tasks[file.session] = list.slice(-TASKS_MAX);
        }
        state.pending[it.id] = {
          id: it.id, lane, tool: it.name, args, line: lineOf(it.name, args), time: it.time ?? iso(now()), model: it.model, version: it.version,
          turn: file.turns?.[lane] ?? 0, project: folder.project ?? null, session: file.session, agent, full, file: fileKey, folder: file.folder,
        };
        dirty = true;
        const ids = Object.keys(state.pending);
        if (ids.length > PENDING_MAX) for (const id of ids.slice(0, ids.length - PENDING_MAX)) delete state.pending[id];
      } else if (it.kind === 'result') {
        const p = state.pending[it.id];
        if (!p) {
          if (off) state.stats.while_off++;
          else if (!store.activity.hasExternal(keyOf(it.id))) state.stats.orphans++;
          dirty = true;
          continue;
        }
        delete state.pending[it.id];
        // The subagent an Agent or Task call started, as Claude Code reports it.
        if (TASK_TOOLS.has(p.tool) && it.taskAgent) {
          const t = (state.tasks[p.session] ?? []).find((x) => x.id === p.id);
          if (t) state.agents[`${p.session}:${it.taskAgent}`] = { type: t.type, description: t.description, call: t.id };
        }
        if (off) {
          // It ended while the folder was off: kept as a call, without anything from its result.
          state.stats.while_off++;
          keep(p, { status: 499, kind: 'off', time: null }, null);
          continue;
        }
        const out = outputOf(it.content);
        const ending = { ...endingOf(it, out.text), time: it.time };
        const output = {
          bytes: out.bytes, sha256: out.sha256, ...(out.images ? { images: out.images, image_bytes: out.image_bytes } : {}),
          ...(p.full && out.text ? { text: textField(out.text, true) } : {}),
        };
        keep(p, ending, output);
      }
    }
  }

  // Read what is new in one transcript. Returns the bytes read.
  function follow(folderName, folder, folderDir, t, budget) {
    const fileKey = `${folderName}/${t.rel}`;
    const abs = path.join(folderDir, t.rel);
    let file = state.files[fileKey];
    if (!file) {
      let st;
      try { st = fs.lstatSync(abs); } catch { return 0; }
      if (!st.isFile() || st.mtimeMs < Date.parse(folder.since) - lookbackMs) return 0;
      file = { folder: folderName, rel: t.rel, session: t.session, agent: t.agent, calls: 0 };
      state.files[fileKey] = file;
      dirty = true;
    }
    const most = Math.max(64 * 1024, Math.min(READ_MAX, budget));
    const r = readNew(abs, file, { maxBytes: most });
    if (r.bytes >= most) caughtUp = false;
    if (r.gone) {
      delete state.files[fileKey];
      dirty = true;
      return 0;
    }
    // Read again from the start: its turns are counted again from the start.
    if (r.restarted) { state.stats.restarts++; file.turns = {}; file.calls = 0; }
    if (r.skipped) state.stats.skipped_lines += r.skipped;
    if (r.state.offset !== file.offset || r.state.ino !== file.ino || r.state.skipping !== file.skipping) dirty = true;
    Object.assign(file, r.state);
    readMeta(folderDir, t);
    for (const line of r.lines) handle(line, file, fileKey, folder);
    return r.bytes;
  }

  // Calls of a folder that is on whose result never came, kept as "no result seen".
  function stale(onFolders) {
    const cut = now() - staleMs;
    for (const p of Object.values(state.pending)) {
      if (!onFolders.has(p.folder)) continue;
      const t = Date.parse(p.time ?? '');
      if (!Number.isFinite(t) || t >= cut) continue;
      delete state.pending[p.id];
      state.stats.no_result++;
      keep(p, { status: 499, kind: 'no_result', time: null }, null);
    }
  }

  const onFolders = () => [...switches.folders].filter(([name, f]) => f.on && !skipped(name));

  // ---------- heard: what the person typed ----------

  // Read what is new in each main session of a folder with heard on, for typed text only. Its own
  // offsets, from each session's start, whatever the calls were read to. A folder with no project
  // waits, unread, until it has one. Returns the bytes read.
  function hear(name, folder, folderDir, budget) {
    if (!folder.heard || !folder.project) return 0;
    let read = 0;
    for (const t of transcripts(folderDir)) {
      if (t.agent) continue;
      if (budget - read <= 0) { wordsUp = false; continue; }
      const fileKey = `${name}/${t.rel}`;
      const placed = Object.hasOwn(state.heard, fileKey);
      const had = state.heard[fileKey] ?? {};
      // Which lines of this file a cut0 without the list (left-out.mjs) has not read: all that come now;
      // of a file it never came to, those of its own session, since others are copied from elsewhere;
      // none of one that is read from its start again.
      let past = placed ? had.past : state.ahead ? 'own' : undefined;
      const most = Math.max(64 * 1024, Math.min(READ_MAX, budget - read));
      const r = readNew(path.join(folderDir, t.rel), had, { maxBytes: most });
      if (r.bytes >= most) wordsUp = false;
      if (r.gone) { if (state.heard[fileKey]) { delete state.heard[fileKey]; dirty = true; } continue; }
      read += r.bytes;
      if (r.restarted) past = undefined;
      for (const line of r.lines) {
        const o = parseLine(line);
        learnPlace(name, folder, o);
        const text = typedOf(o);
        if (!text) continue;
        const time = typeof o.timestamp === 'string' && Number.isFinite(Date.parse(o.timestamp)) ? new Date(Date.parse(o.timestamp)).toISOString() : null;
        // A message with no time cannot be placed against the switches: not kept.
        if (!time || whileOff(folder, time) || whileHeardOff(folder, time) || left.off(name, time) || left.heardOff(name, time)) { state.stats.heard_while_off++; continue; }
        const session = typeof o.sessionId === 'string' && SESSION.test(o.sessionId) ? o.sessionId : t.session;
        const key = lineKey(session, o, line);
        if (left.dropped(key)) continue;
        const unread = past === 'all' || (past === 'own' && session === t.session);
        if (!unread && (left.lost(name, session, time) || left.lost(name, t.session, time))) { if (!hasHeard(store.db, key, time)) leave(time, placed); continue; }
        if (keepHeard(store.db, { key, project: folder.project, folder: name, session, time, text, now: iso(now()) })) state.stats.heard++;
      }
      if (r.state.offset !== had.offset || r.state.ino !== had.ino || r.state.skipping !== had.skipping) dirty = true;
      state.heard[fileKey] = { ino: r.state.ino, dev: r.state.dev, offset: r.state.offset, skipping: r.state.skipping, ...(past ? { past } : {}) };
    }
    return read;
  }

  // A typed message that stays out, since nothing says whether it was off or dropped. One in a file
  // that was not read before may be one of those counted already.
  function leave(time, placed) {
    const l = state.left ??= { words: 0, from: null, to: null, told: false };
    if (l.words > 0 && l.from === null && !placed) return;
    // From when to when is known only when it is for all of them.
    if (l.words === 0) l.from = l.to = time;
    else if (l.from !== null) { if (time < l.from) l.from = time; if (time > l.to) l.to = time; }
    l.words++;
    dirty = true;
  }
  const leftLine = ({ words: n, from, to }) => `${n} typed message${n === 1 ? '' : 's'} of the chats you follow${from ? (day(from) === day(to) ? `, from ${day(from)},` : `, from ${day(from)} to ${day(to)},`) : ''} ${n === 1 ? 'stays' : 'stay'} out of this log: nothing in it says ${n === 1 ? 'whether you had turned it off or dropped it then. It is' : 'which of them you had turned off or dropped then. They are'} still in the chat files on this Mac.`;
  const usageOf = (lane) => mostOf(state.usage?.[lane], state.was?.[lane]);
  const leftNow = () => (state.left?.words > 0 ? state.left : null);

  // The switches, as the log says them now. A change of them is written with what was read (out).
  function look() {
    readSwitches(store.db, switches);
    if ((switches.folders.size || switches.sessions.size) && state.out?.at !== switches.last) dirty = true;
  }

  // One pass: read the switches from the log, then what is new in each folder that is on.
  function tick() {
    showRunning();
    for (const late of state.late?.splice(0) ?? []) keep(...late);
    look();
    const on = onFolders();
    caughtUp = true;
    wordsUp = true;
    let read = 0;
    const before = state.stats.calls;
    if (on.length) {
      const real = realRoot();
      let budget = os.loadavg()[0] > loadLimit ? BUSY_BYTES : tickBytes;
      for (const [name, folder] of on) {
        if (budget <= 0) { caughtUp = false; break; }
        const fp = folderPath(real, name);
        if (!fp) continue;
        try {
          for (const t of transcripts(fp)) {
            if (budget <= 0) { caughtUp = false; break; }
            const n = follow(name, folder, fp, t, budget);
            read += n;
            budget -= n;
          }
        } catch (e) {
          state.stats.errors++;
          dirty = true;
          log(`claude-code connector: a folder could not be read (${e.code ?? 'error'})`);
        }
      }
      stale(new Set(on.map(([name]) => name)));
      let heardBudget = os.loadavg()[0] > loadLimit ? BUSY_BYTES : tickBytes;
      for (const [name, folder] of on) {
        if (heardBudget <= 0) { wordsUp = false; break; }
        const fp = folderPath(real, name);
        if (!fp) continue;
        try {
          const n = hear(name, folder, fp, heardBudget);
          read += n;
          heardBudget -= n;
        } catch (e) {
          state.stats.errors++;
          dirty = true;
          log(`claude-code connector: heard could not be read (${e.code ?? 'error'})`);
        }
      }
    }
    const shown = JSON.stringify(running());
    if (shown !== lastShown) { lastShown = shown; store.activity.changed?.(); }
    lastTick = iso(now());
    // Said once, when all of it is known.
    if (on.length && caughtUp && wordsUp && leftNow() && !state.left.told) {
      log(`claude-code: ${leftLine(state.left)}`);
      state.left.told = true;
      dirty = true;
    }
    save();
    return { read, calls: state.stats.calls - before, on: on.length };
  }

  // ---------- the owner's views ----------

  // Calls seen but whose result is not yet, in the folders that are on, newest first.
  function running() {
    const on = new Set(onFolders().map(([name]) => name));
    const cut = now() - Math.min(staleMs, RUNNING_MS);
    return Object.values(state.pending)
      .filter((p) => on.has(p.folder) && !(Date.parse(p.time) < cut))
      .map((p) => ({ lane: p.lane, tool: p.tool, line: p.line, since: p.time, project: p.project, team: p.session, agent: agentOf(p.session, p.agent), turn: p.turn }))
      .sort((a, b) => String(b.since ?? '').localeCompare(String(a.since ?? '')));
  }
  // Shown in the activity log's "now" view while the connector runs.
  const showRunning = () => store.activity.addRunning?.(running);
  showRunning();

  // The names the folders read lists: each folder right inside the projects folder, and each folder
  // that is on.
  function listed(real) {
    const names = new Set();
    if (real) {
      try {
        for (const e of fs.readdirSync(real, { withFileTypes: true })) if (e.isDirectory() && FOLDER.test(e.name) && !e.name.startsWith('.')) names.add(e.name);
      } catch { /* unreadable: none listed */ }
    }
    for (const [name, f] of switches.folders) if (f.on) names.add(name);
    return names;
  }
  // What the work folder follower asks when the owner names a folder by its Claude Code name: where
  // that folder is, and which folders the read lists. For cut0's own use, never part of a read.
  const places = {
    placeOf,
    names() {
      readSwitches(store.db, switches);
      return listed(realRoot());
    },
    // Whether the chats are read up to now, as far as they are read at all: the calls that say who
    // wrote a file are then kept.
    readUp: () => { if (!timer || caughtUp) return true; readSwitches(store.db, switches); return onFolders().length === 0; },
  };

  function status() {
    readSwitches(store.db, switches);
    const real = realRoot();
    const names = listed(real);
    const files = Object.values(state.files);
    const folders = [...names].sort().map((name) => {
      const sw = switches.folders.get(name);
      const fp = folderPath(real, name);
      const mine = files.filter((f) => f.folder === name);
      let sessions = 0;
      if (fp) { try { sessions = fs.readdirSync(fp).filter((n) => SESSION_FILE.test(n)).length; } catch { /* none */ } }
      return {
        name, on: !!sw?.on, project: sw?.on ? sw.project : null, since: sw?.on ? sw.since : null, found: !!fp, sessions,
        heard: !!sw?.heard, heard_since: sw?.heard ? sw.heard_since : null,
        // Whether cut0 knows where this folder is on this Mac. The path itself is in no read.
        has_path: placeOf(name) !== null,
        followed: mine.length, calls: mine.reduce((s, f) => s + callsOf(f), 0), off_times: sw?.gaps?.length ?? 0,
        ...(skipped(name) ? { skipped: 'cut0 runs agents here itself; their own stream is the record of those runs' } : {}),
      };
    });
    return {
      source: SOURCE, found: !!real, folders, running: running(), last_tick: lastTick, stats: { ...state.stats, pending: Object.keys(state.pending).length },
      ...(leftNow() ? { left_out: { words: state.left.words, from: state.left.from, to: state.left.to } } : {}),
      line: `${folders.filter((f) => f.on && !f.skipped).length} of ${folders.length} Claude Code folders are on. Every folder is off until the owner turns it on; full text is off for every session until the owner turns it on for that session; heard (keeping what the person types) is off for every folder until the owner turns it on for that folder.${leftNow() ? ` ${leftLine(state.left)}` : ''}`,
    };
  }

  function sessions(q) {
    const name = q.get('folder');
    if (typeof name !== 'string' || !FOLDER.test(name) || name.startsWith('.')) throw new Refusal({ field: 'folder', fix: 'folder is the name of one folder in the Claude Code projects folder.' });
    const fp = folderPath(realRoot(), name);
    if (!fp) throw new Refusal({ field: 'folder', fix: `no folder ${JSON.stringify(name)} in the Claude Code projects folder.` }, 404);
    const sw = switches.folders.get(name);
    const list = transcripts(fp).map((t) => {
      let st = null;
      try { st = fs.lstatSync(path.join(fp, t.rel)); } catch { /* gone */ }
      const f = state.files[`${name}/${t.rel}`];
      return {
        session: t.session, ...(t.agent ? (({ id, ...about }) => ({ agent: id, ...about }))(agentOf(t.session, t.agent)) : {}), lane: laneOf(t.session, t.agent), bytes: st?.size ?? null,
        modified: st ? iso(st.mtimeMs) : null, followed: !!f, read_to: f?.offset ?? 0, calls: callsOf(f),
        full_text: switches.sessions.get(t.session)?.full_text === true,
      };
    }).sort((a, b) => String(b.modified ?? '').localeCompare(String(a.modified ?? '')));
    return { folder: name, on: !!sw?.on, project: sw?.on ? sw.project : null, ...(skipped(name) ? { skipped: true } : {}), sessions: list.slice(0, 500), more: list.length > 500 };
  }

  // One followed session as the board shows it: its lanes (the session's own, then each subagent's
  // by its first step) and its task list as it stands now, folded from the session's own task-list
  // calls. Null for a session cut0 never followed and never kept a step of.
  function sessionView(session) {
    const files = Object.values(state.files).filter((f) => f.session === session);
    const main = laneOf(session);
    const folder = files[0]?.folder ?? null;
    const fp = folder ? folderPath(realRoot(), folder) : null;
    // Eagerly refresh session title and subagent meta.json on read so freshly started sessions do
    // not return null titles/types in their first minute.
    if (fp && (!state.titles[session]?.title)) scanSessionHead(fp, session);
    const agentIds = new Map();
    for (const f of files) {
      if (f.agent) {
        agentIds.set(laneOf(session, f.agent), f.agent);
        if (fp) readMeta(fp, { session, agent: f.agent, rel: f.rel });
      }
    }
    for (const p of Object.values(state.pending)) {
      if (p.session === session && p.agent) {
        agentIds.set(p.lane, p.agent);
        if (fp) readMeta(fp, { session, agent: p.agent, rel: `${session}/subagents/agent-${p.agent}.jsonl` });
      }
    }
    const tally = new Map(store.activity.tally(main).map((t) => [t.lane, t]));
    if (!files.length && !tally.size) return null;
    const flying = running().filter((r) => r.team === session);
    const sessionTitle = state.titles[session]?.title ?? null;
    const laneOut = (lane) => {
      const id = lane === main ? null : agentIds.get(lane) ?? null;
      const a = id ? agentOf(session, id) : null;
      // Finished: as its meta.json says, else whether its parent's call has its result.
      const call = id ? state.agents[`${session}:${id}`]?.call : null;
      const t = tally.get(lane);
      const u = usageOf(lane);
      const wRow = store.activeWorkOf?.(lane) ?? store.workOf?.(lane);
      const scName = wRow?.scene_name ?? (wRow?.scene ? store.sceneRow?.(wRow.project, wRow.scene)?.name ?? null : null);
      const work = wRow && (wRow.scene || wRow.thread)
        ? { project: wRow.project, scene: wRow.scene ?? null, ...(scName ? { scene_name: scName } : {}), thread: wRow.thread ?? null, run: wRow.run ?? null, by: wRow.by ?? null, ...(wRow.reported ? { reported: true } : {}), time: wRow.time }
        : null;
      return {
        lane, agent: id, title: lane === main ? sessionTitle : (a?.description ?? null), type: a?.type ?? null,
        finished: typeof a?.finished === 'boolean' ? a.finished : call ? !state.pending[call] : null,
        steps: t?.steps ?? 0, first: t?.first ?? null, last: t?.last ?? null, active_s: t?.active_s ?? 0,
        work,
        usage: {
          input_tokens: u?.input_tokens ?? 0,
          output_tokens: u?.output_tokens ?? 0,
          cache_read_tokens: u?.cache_read_tokens ?? 0,
          cost_usd: u?.cost_usd ?? null,
        },
        line: t?.last_call ? callLine(t.last_call) : null,
        in_flight: flying.filter((r) => r.lane === lane).map((r) => ({ tool: r.tool, line: r.line, since: r.since })),
      };
    };
    const subs = [...new Set([...agentIds.keys(), ...tally.keys()])].filter((l) => l !== main).map(laneOut)
      .sort((x, y) => String(x.first ?? x.in_flight.at(-1)?.since ?? '').localeCompare(String(y.first ?? y.in_flight.at(-1)?.since ?? '')) || x.lane.localeCompare(y.lane));
    const sw = folder ? switches.folders.get(folder) : null;
    return {
      session, title: sessionTitle, folder, on: !!sw?.on && !skipped(folder), project: sw?.on ? sw.project ?? null : null,
      full_text: switches.sessions.get(session)?.full_text === true,
      lanes: [laneOut(main), ...subs], plan: foldPlan(store.activity.planRows(main)),
    };
  }
  function session(q) {
    const id = q.get('session');
    if (typeof id !== 'string' || !SESSION.test(id)) throw new Refusal({ field: 'session', fix: 'session is the id of one Claude Code session, as /api/board/claude-code/sessions lists it.' });
    readSwitches(store.db, switches);
    const v = sessionView(id);
    if (!v) throw new Refusal({ field: 'session', fix: `cut0 has not followed a session ${JSON.stringify(id)}: turn its folder on first.` }, 404);
    return { time: iso(now()), ...v };
  }
  // The sessions of the folders that are on with a step kept in the last FOLLOWED_MS, or a call in
  // flight, newest first, at most FOLLOWED_MAX: what the owner's stream sends as followed.
  function followed() {
    const on = new Set(onFolders().map(([name]) => name));
    const byLane = new Map();
    for (const f of Object.values(state.files)) if (on.has(f.folder)) byLane.set(laneOf(f.session), f.session);
    const latest = new Map();
    const seen = (sessionId, t) => { if (sessionId && String(t ?? '') > String(latest.get(sessionId) ?? '')) latest.set(sessionId, t); };
    for (const r of store.activity.recentLanes(VIA, iso(now() - FOLLOWED_MS))) seen(byLane.get(r.lane.split('.')[0]), r.last);
    for (const r of running()) seen(r.team, r.since);
    return [...latest].sort((x, y) => String(y[1]).localeCompare(String(x[1]))).slice(0, FOLLOWED_MAX).map(([id]) => sessionView(id)).filter(Boolean);
  }

  return {
    tick,
    status,
    running,
    followed,
    places,
    // The own title of the session with this lane, or null.
    titleOfLane: (lane) => Object.entries(state.titles).find(([session, x]) => x?.title && laneOf(session) === lane)?.[1].title ?? null,
    skipWorkingFolder,
    skips: skipped,
    // The answer for one board path, or undefined when the path is not one of these.
    route(p, q) {
      if (p === '/api/board/claude-code') return status();
      if (p === '/api/board/claude-code/sessions') return sessions(q);
      if (p === '/api/board/claude-code/session') return session(q);
      if (p === '/api/board/heard') {
        const project = q.get('project');
        checkProjectId(project, 'project');
        store.needProject?.(project);
        return { time: iso(now()), ...heardBoard(store.db, project) };
      }
      return undefined;
    },
    start() {
      if (timer) return;
      timer = setInterval(() => {
        try { tick(); } catch (e) { log(`claude-code connector: ${e.message}`); }
      }, everyMs);
      timer.unref();
    },
    stop() {
      clearInterval(timer);
      timer = null;
      store.activity.dropRunning?.(running);
      try { look(); save(); } catch { /* the data folder is gone */ }
    },
  };
}
