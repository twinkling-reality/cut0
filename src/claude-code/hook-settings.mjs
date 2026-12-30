// The lines in Claude Code's settings that make a chat hear cut0 by itself (hooks.mjs), put in and taken
// out by a command the owner runs or a press of theirs, and by nothing else.
//
// One of two files is written. <project>/.claude/settings.local.json is for this person and this project
// and is not shared with it. The home folder's own .claude/settings.json, which holds for every folder, is
// written by the one press in cut0 alone (every-folder.mjs), never by a command. What is in the
// file stays as it is: cut0's entries are added beside the person's, and taking them out takes those
// alone, and the file and the folder with them when cut0 made them and nothing else is in them. A file
// cut0 could not write back as it was is not written at all.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { readRegularNoFollow, writeFileAtomic } from '../io-safe.mjs';
import { hookEntries } from './hooks.mjs';

const MOST_BYTES = 4 * 1024 * 1024;
export const SETTINGS = path.join('.claude', 'settings.local.json');
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
// An entry of cut0's: it runs cut0's own file with the word hook and a chat's name.
const OURS = /[\\/]cut0\.mjs'?"? hook ([A-Za-z0-9:._-]+)(?: |$)/;
const laneOf = (h) => (typeof h?.command === 'string' ? OURS.exec(h.command)?.[1] ?? null : null);
// One that holds for every folder: it runs the script cut0 keeps in its key folder, and names no chat.
const EVERY_LINE = /[\\/]cut0-hear'(?: --(?:again|wait))?$/;
// The two files: its name in .claude, and what tells an entry of cut0's in it.
const LOCAL = Object.freeze({ name: 'settings.local.json', of: laneOf });
export const EVERY = Object.freeze({ name: 'settings.json', of: (h) => (typeof h?.command === 'string' && EVERY_LINE.test(h.command) ? h.command.replace(/ --(?:again|wait)$/, '') : null) });

const stat = (p) => { try { return fs.lstatSync(p); } catch (e) { if (['ENOENT', 'ENOTDIR'].includes(e.code)) return null; throw e; } };

// The project folder a person names, as it really is, or a plain line why cut0 writes nothing there.
export function projectFolder(given, home = os.homedir()) {
  let real;
  try { real = fs.realpathSync.native(path.resolve(given)); } catch { throw new Said(`There is no folder ${given}.`); }
  if (!fs.statSync(real).isDirectory()) throw new Said(`${real} is not a folder.`);
  let homeReal = home;
  try { homeReal = fs.realpathSync.native(home); } catch { /* none */ }
  if (real === path.parse(real).root || real === homeReal) throw new Said(`${real} is not a project's folder: settings there would reach every chat of yours. Run this in the folder the agent chat works in.`);
  if (path.basename(real) === '.claude') throw new Said(`${real} is Claude Code's own folder. Run this in the folder the agent chat works in.`);
  return real;
}

// What is there now: { file, dir, dirThere, raw, value, indent, end }.
function read(folder, which) {
  const dir = path.join(folder, '.claude');
  const file = path.join(dir, which.name);
  const d = stat(dir);
  if (d && !d.isDirectory()) throw new Said(`${dir} is ${d.isSymbolicLink() ? 'a link' : 'not a folder'}, so cut0 writes nothing there.`);
  const f = stat(file);
  if (!f) return { file, dir, dirThere: !!d, raw: null, value: {}, indent: 2, end: '\n' };
  if (!f.isFile()) throw new Said(`${file} is ${f.isSymbolicLink() ? 'a link' : 'not a file'}, so cut0 does not write it.`);
  const raw = readRegularNoFollow(file, { maxBytes: MOST_BYTES, encoding: 'utf8' });
  let value;
  try { value = JSON.parse(raw); } catch (e) { throw new Said(`${file} is not valid JSON (${e.message}), so cut0 does not write it. Correct it, then run this again.`); }
  if (!isObject(value) || (value.hooks !== undefined && !isObject(value.hooks))) throw new Said(`${file} is not settings cut0 can add to: its hooks are not a list by event. Nothing was changed.`);
  const indent = /^\{\r?\n([ \t]+)"/.exec(raw)?.[1] ?? (raw.includes('\n') ? 2 : raw.trim() === '{}' ? 2 : 0);
  return { file, dir, dirThere: true, raw, value, indent, end: /\n$/.test(raw) ? '\n' : '', mode: f.mode & 0o777 };
}
const text = (s, value) => `${JSON.stringify(value, null, s.indent)}${s.end}`;
// Without the white space between its parts: two texts of one value, laid out in two ways, are the same.
const bare = (raw) => raw.replace(/"(?:[^"\\]|\\.)*"|\s+/g, (m) => (m[0] === '"' ? m : ''));

// The settings without cut0's entries: { value, lanes }, the chats they were for (which.of). made: the events whose
// lists were made for them, or null when that is not known: an empty list the person had stays.
function without(value, which, made = null) {
  const out = structuredClone(value);
  const lanes = new Set();
  for (const [event, groups] of Object.entries(out.hooks ?? {})) {
    if (!Array.isArray(groups)) continue;
    const left = [];
    for (const g of groups) {
      if (!Array.isArray(g?.hooks) || !g.hooks.some(which.of)) { left.push(g); continue; }
      for (const h of g.hooks) if (which.of(h)) lanes.add(which.of(h));
      const rest = g.hooks.filter((h) => !which.of(h));
      if (rest.length) left.push({ ...g, hooks: rest });
    }
    if (left.length || left.length === groups.length || (made && !made.includes(event))) out.hooks[event] = left; else delete out.hooks[event];
  }
  return { value: out, lanes: [...lanes] };
}

// What adding a chat's lines does, before anything is written: { file, text, entries, replaces, spacing,
// off }. spacing: the file's own layout changes, no value of it; off: its hooks are switched off.
export function planAdd(folder, command, which = LOCAL) {
  const s = read(folder, which);
  if (s.raw !== null && bare(s.raw) !== JSON.stringify(s.value)) {
    throw new Said(`${s.file} says something twice, or in a way cut0 could not write back as it is, so cut0 does not write it. cut0 hooks show prints the lines, to put in by hand.`);
  }
  const { value, lanes } = without(s.value, which);
  const entries = hookEntries(command);
  const had = s.value.hooks;
  const made = { dir: !s.dirThere, file: s.raw === null, hooks: had === undefined, events: Object.keys(entries).filter((e) => had?.[e] === undefined) };
  value.hooks ??= {};
  for (const [event, groups] of Object.entries(entries)) {
    if (value.hooks[event] !== undefined && !Array.isArray(value.hooks[event])) throw new Said(`${s.file} has something else than a list under hooks, ${event}, so cut0 does not write it.`);
    value.hooks[event] = [...(value.hooks[event] ?? []), ...groups];
  }
  const out = text(s, value);
  return {
    ...s, text: out, entries, replaces: lanes, made, same: out === s.raw,
    spacing: s.raw !== null && text(s, s.value) !== s.raw, off: s.value.disableAllHooks === true,
  };
}
export function add(plan) {
  if (plan.same) return;
  if (!plan.dirThere) fs.mkdirSync(plan.dir, { mode: 0o755 });
  unchanged(plan);
  writeFileAtomic(plan.file, plan.text, { mode: plan.mode ?? 0o644 });
}
// Between being shown and being written the file was not changed by anyone.
function unchanged(s) {
  const now = stat(s.file) ? readRegularNoFollow(s.file, { maxBytes: MOST_BYTES, encoding: 'utf8' }) : null;
  if (now !== s.raw) throw new Said(`${s.file} was changed meanwhile, so nothing was written. Run this again.`);
}

// What taking them out does: null when there are none. madeFor(lane): what was made for a chat's lines
// here, as planAdd gave it, or null when that is not known.
export function planRemove(folder, madeFor = () => null, which = LOCAL) {
  const s = read(folder, which);
  if (s.raw === null) return null;
  const made = without(s.value, which).lanes.map(madeFor).find(Boolean) ?? null;
  const { value, lanes } = without(s.value, which, made?.events ?? null);
  if (!lanes.length) return null;
  if (bare(s.raw) !== JSON.stringify(s.value)) throw new Said(`${s.file} says something twice, or in a way cut0 could not write back as it is, so cut0 does not write it. Take out the entries that run cut0.mjs hook by hand.`);
  if (made?.hooks !== false && value.hooks && !Object.keys(value.hooks).length) delete value.hooks;
  const empty = !Object.keys(value).length;
  return { ...s, lanes, text: text(s, value), gone: empty && made?.file === true, dirGone: empty && made?.file === true && made?.dir === true };
}
export function remove(plan) {
  unchanged(plan);
  if (!plan.gone) { writeFileAtomic(plan.file, plan.text, { mode: plan.mode ?? 0o644 }); return; }
  fs.unlinkSync(plan.file);
  if (plan.dirGone) try { fs.rmdirSync(plan.dir); } catch { /* something else is in it */ }
}
// The entries of cut0's that are there: what which.of says of each, or a Said when the file cannot be read.
export const linesThere = (folder, which = LOCAL) => without(read(folder, which).value, which).lanes;
// The commands a chat's lines run in a project's settings, as they stand there.
export const linesOf = (folder, lane) => Object.values(read(folder, LOCAL).value.hooks ?? {}).flat().flatMap((g) => (Array.isArray(g?.hooks) ? g.hooks : [])).filter((h) => laneOf(h) === lane).map((h) => h.command);
