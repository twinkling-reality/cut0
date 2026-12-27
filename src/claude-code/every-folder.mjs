// One press, "Connect Claude", after which every chat of Claude Code on this Mac can be connected without
// another: the lines that make a chat hear cut0 (hooks.mjs) stand in the home folder's own settings, where
// they hold for every folder, instead of in each project's.
//
// They are written by the owner's press alone (the act connect_claude) and taken out by another. A chat's
// command has no way to write them. What they run is a small script in the key folder, which cut0 writes
// again whenever it starts, so that the lines stay as they are while cut0 is updated or moved:
//
//   <key folder>/cut0-hear           what the lines run
//   <key folder>/cut0                the command an agent runs (cut0 use, cut0 call)
//   <key folder>/chats/folders.list  the folders of the chats that are connected
//
// The script runs in every folder the person uses Claude Code in, also where there is no film: there it
// compares the folder with that list and ends. No other program is started, and nothing of the folder or of
// what is said in it is read, sent or written down.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Refusal, requestMeta, unknownFields } from '../refusal.mjs';
import { Said } from '../cli-said.mjs';
import { writeFileAtomic } from '../io-safe.mjs';
import { readRecord } from '../key-folder.mjs';
import { CUT0, nodePath } from '../agent-loop/lines.mjs';
import { LIST, foldersOf, keptKeys, listFolders } from '../agent-loop/connection.mjs';
import { EVERY, add, linesThere, planAdd, planRemove, remove } from './hook-settings.mjs';

export const SOURCE = 'every-folder';
export const HEAR = 'cut0-hear';
export const COMMAND = 'cut0';
const quoted = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
// Where the script has gone with its key folder, the line says nothing and does not fail.
export const everyLine = (keyDir) => { const p = quoted(path.join(keyDir, HEAR)); return `test ! -x ${p} || exec ${p}`; };

export const hearScript = (keyDir, { node = nodePath(), cut0 = CUT0 } = {}) => `#!/bin/sh
# cut0 writes this, again whenever it starts. Claude Code runs it in every folder, because you pressed
# Connect Claude in cut0. Where no chat is connected it ends at once: nothing of the folder or of what is
# said in it is read, sent or written down.
list=${quoted(path.join(keyDir, LIST))}
[ -r "$list" ] && cd -- "\${CLAUDE_PROJECT_DIR:-.}" 2>/dev/null || exit 0
here=$(pwd -P)/
while IFS='	' read -r how lane folder; do
  case $here in
    "$folder"/) break ;;
    "$folder"/*) [ "$how" = + ] && break ;;
  esac
done < "$list"
[ -n "$lane" ] || exit 0
node=${quoted(node)}
cut0=${quoted(cut0)}
[ -x "$node" ] && [ -f "$cut0" ] || exit 0
exec "$node" "$cut0" hook "$lane" --keys ${quoted(keyDir)} "$@"
`;
export const commandScript = (keyDir, { node = nodePath(), cut0 = CUT0 } = {}) => `#!/bin/sh
# cut0 writes this, again whenever it starts: the command an agent runs.
exec ${quoted(node)} ${quoted(cut0)} "$@" --keys ${quoted(keyDir)}
`;

// How an agent knows what to do when the person says "use cut0", in whatever folder.
const SKILL = path.join('.claude', 'skills', 'cut0');
const MADE_BY = '<!-- cut0 wrote this when you pressed Connect Claude, and takes it out when you disconnect it. -->';
export const skillText = (keyDir) => `---
name: cut0
description: Use when the person says "use cut0", or wants to see, compare or choose between the versions of a film you make. Connects this chat to cut0 in the folder it works in and says how to go on.
---
${MADE_BY}

cut0 shows the person the versions of their film that you make, with what changed and why, and hands you what
they pick and write. Run this once, in the folder you work in:

\`\`\`sh
${quoted(path.join(keyDir, COMMAND))} use
\`\`\`

It connects this chat and opens the film on their screen, or says what they have to answer first. Then do what
it prints: how to call cut0's tools, where to save versions, and what begins and ends a turn. Never ask the
person to type a path, paste a key or run a command.
`;

const isFile = (p) => { try { return fs.lstatSync(p).isFile(); } catch { return false; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

// home: whose settings. can: whether this cut0 may write there: a trial never does (ingest/choose.mjs ownScreen).
export function createEveryFolder({ store, keyDir, home = os.homedir(), can = false, log = () => {} }) {
  const { db } = store;
  const last = db.prepare("SELECT id, time, payload FROM events WHERE kind = 'connector' AND actor_type = 'owner' AND json_extract(payload, '$.source') = ? ORDER BY id DESC LIMIT 1");
  const skill = path.join(home, SKILL, 'SKILL.md');
  const line = everyLine(keyDir);
  // The owner's press that stands, { event, time }, or null.
  function press() {
    const row = last.get(SOURCE);
    return row && JSON.parse(row.payload).on === true ? { event: row.id, time: row.time } : null;
  }
  const there = () => isDir(path.join(home, '.claude'));
  const lines = () => { try { return linesThere(home, EVERY); } catch (e) { if (e instanceof Said) return []; throw e; } };
  const isOn = () => !!press() && lines().includes(line);

  function scripts() {
    for (const [name, text] of [[HEAR, hearScript(keyDir)], [COMMAND, commandScript(keyDir)]]) writeFileAtomic(path.join(keyDir, name), text, { mode: 0o700, fsync: false });
    listFolders(keyDir, true);
  }
  function skillIn() {
    if (fs.lstatSync(path.join(home, SKILL), { throwIfNoEntry: false }) && !(isFile(skill) && fs.readFileSync(skill, 'utf8').includes(MADE_BY))) return; // one of the person's own
    fs.mkdirSync(path.dirname(skill), { recursive: true });
    writeFileAtomic(skill, skillText(keyDir), { mode: 0o644, fsync: false });
  }
  function skillOut() {
    if (!isFile(skill) || !fs.readFileSync(skill, 'utf8').includes(MADE_BY)) return;
    fs.unlinkSync(skill);
    try { fs.rmdirSync(path.dirname(skill)); } catch { /* something else is in it */ }
  }
  function putIn() { scripts(); add(planAdd(home, line, EVERY)); skillIn(); }
  function takeOut() {
    listFolders(keyDir, false);
    const plan = planRemove(home, () => null, EVERY);
    if (plan) remove(plan);
    skillOut();
  }

  store.ownerOp('connect_claude', (input, request) => {
    const extra = unknownFields(input ?? {}, ['op', 'on'], { what: 'connecting Claude' });
    if (extra.length) throw new Refusal(extra);
    if (typeof input.on !== 'boolean') throw new Refusal({ field: 'on', fix: 'on is true (every chat of Claude Code on this Mac can use cut0) or false.' });
    const check = () => {
      if (!can) throw new Refusal({ field: 'op', fix: 'this is a trial of cut0: it writes nothing in your settings of Claude Code.' }, 409);
      if (input.on && !there()) throw new Refusal({ field: 'op', fix: 'Claude Code is not on this Mac, or was never started: there is no folder .claude in your home folder.' }, 409);
    };
    check();
    return { kind: 'connector', project: null, ref: null, about: null, class: 'N', payload: { source: SOURCE, program: 'claude-code', on: input.on, request: requestMeta(request) }, check };
  });

  const read = db.prepare("SELECT payload FROM events WHERE id = ? AND kind = 'connector' AND actor_type = 'owner'");
  function state() {
    const at = press();
    const on = !!at && lines().includes(line);
    // Connected folder by folder, by a press of the person's for each: they are not asked for the one for all.
    const folders = on ? 0 : keptKeys(keyDir).reduce((n, { lane }) => n + foldersOf(keyDir, lane).filter((f) => f.hooks !== false && !f.program).length, 0);
    return { program: 'Claude', there: there(), can, on, ...(at && !on ? { gone: true } : {}), ...(folders ? { folders } : {}) };
  }
  return {
    // The press every act without one rests on, while its lines are there; null when there is none.
    stands: () => (isOn() ? press() : null),
    state,
    route(p, params) {
      if (p !== '/api/board/claude') return undefined;
      for (const k of params.keys()) throw new Refusal({ field: k, fix: 'this read takes nothing.' });
      return state();
    },
    written(list) {
      const p = list.map((w) => read.get(w.id)).filter(Boolean).map((r) => JSON.parse(r.payload)).find((x) => x.source === SOURCE);
      if (!p) return {};
      try { if (p.on) putIn(); else takeOut(); } catch (e) {
        if (!(e instanceof Said)) log(`every folder: ${String(e?.message ?? e).slice(0, 200)}`);
        return { claude: { ...state(), wrong: e instanceof Said ? e.message : 'The settings of Claude Code could not be written.' } };
      }
      return { claude: state() };
    },
    // As cut0 starts: what the lines run is of this cut0, wherever it stands now. Lines the person took out
    // are not put in again. Those of a key folder whose data folder is gone were this cut0's before it was moved.
    start() {
      if (!can || !press()) return;
      try {
        const had = lines();
        if (had.includes(line)) { scripts(); if (isFile(skill)) skillIn(); return; }
        const other = had.map((l) => /^test ! -x '(.*)' \|\| exec /.exec(l)?.[1]?.replace(/'\\''/g, "'")).filter(Boolean).map((p) => readRecord(path.dirname(p)));
        if (had.length && other.every((r) => r && !isDir(r.data))) putIn();
      } catch (e) { log(`every folder: ${String(e?.message ?? e).slice(0, 200)}`); }
    },
  };
}
