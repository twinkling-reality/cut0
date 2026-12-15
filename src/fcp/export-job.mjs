// The work on a base, done on a thread of its own so the daemon goes on answering while a long
// timeline is read, matched and written (export-worker.mjs runs runJob; onThread starts it, with a
// deadline and a heap limit, as the guides are made). A job is one of:
//   take:    a file the owner gave (bytes): what it is (timelineOf), its sha256 and its item count,
//            or refused with why;
//   list:    a kept base (file, sha256): its items and version, for an agent;
//   edits:   the base with an agent's edits done (exportOver);
//   version: the base with a version's ranges done (overVersion).
// The daemon sends what the thread needs from the store: paths ([path, asset id] of the project's
// files), opaque (the asset ids an agent may not edit: held whole; a file not among paths is not
// edited either) and media ([asset id, { asset, src }] a new clip may play). The thread reads the
// base itself and checks it is the file cut0 kept.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { parseXml } from './xml.mjs';
import { CARRIED, describe, exportOver, overVersion } from './export.mjs';
import { Refusal } from '../refusal.mjs';
import { readTv, ratOf } from '../time.mjs';

// How long one job may run and how much heap its thread has; how many run at once, how many wait,
// and how long one may wait for a thread.
export const EXPORT_MS = 30000;
export const WAIT_MS = 60000;
export const EXPORT_HEAP_MB = 512;
export const MOST_EXPORTING = 2;
export const MOST_WAITING = 8;
// The most elements a base may have. A job's heap grows with the file's elements (about 3 KB an
// element for a version, the most of any job), not with its bytes: at this many, every job fits in
// the heap above with room to spare.
export const MOST_ELEMENTS = 150000;
const elementsOf = (text) => { let n = 0; for (let i = text.indexOf('<'); i >= 0; i = text.indexOf('<', i + 1)) { const c = text.charCodeAt(i + 1); if (c !== 47 && c !== 33 && c !== 63) n++; } return n; };
function small(text) {
  const n = elementsOf(text);
  if (n > MOST_ELEMENTS) throw new Refusal({ field: 'base', fix: `the file has ${n} elements; a base has at most ${MOST_ELEMENTS}, as many as thousands of clips with many effect parameters each: export a shorter project from Final Cut Pro, or export without a base.` }, 413);
  return text;
}
const WORKER = new URL('./export-worker.mjs', import.meta.url);

const NOT_FCPXML = 'the file is not FCPXML: export the project from Final Cut Pro as XML.';

// A file's bytes as the text cut0 carries: UTF-8, with or without a byte order mark; any other
// encoding is refused, never turned into other characters.
export function textOf(bytes) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  const declared = /^(?:﻿)?<\?xml[^>]*\bencoding\s*=\s*["']([^"']+)["']/.exec(buf.subarray(0, 200).toString('latin1').replace(/^ï»¿/, '﻿'));
  if (declared && !/^utf-?8$/i.test(declared[1])) throw new Refusal({ field: 'base', fix: `the file says it is in ${declared[1].slice(0, 20)}; cut0 carries FCPXML in UTF-8 only. Export it from Final Cut Pro again in UTF-8.` });
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf); } catch { throw new Refusal({ field: 'base', fix: `the file is not UTF-8 text. ${NOT_FCPXML}` }); }
}

// What a file says of its one project: its uid, when it was saved, its length and a frame's length.
export function timelineOf(text) {
  let root;
  try { root = parseXml(String(text).replace(/^﻿/, '')); } catch { throw new Refusal({ field: 'base', fix: NOT_FCPXML }); }
  if (root.tag !== 'fcpxml') throw new Refusal({ field: 'base', fix: NOT_FCPXML });
  const version = root.attrs.get('version') ?? null;
  if (!CARRIED.includes(version)) throw new Refusal({ field: 'base', fix: `the file is FCPXML ${String(version).slice(0, 20)}; cut0 carries ${CARRIED[0]} to ${CARRIED.at(-1)} faithfully. Export it from Final Cut Pro again in one of those versions, or export without a base.` });
  const projects = [];
  const walk = (el) => { for (const c of el.children) { if (c.tag === 'project') projects.push(c); else if (c.tag !== 'resources') walk(c); } };
  walk(root);
  if (projects.length !== 1) throw new Refusal({ field: 'base', fix: projects.length ? `the file holds ${projects.length} projects: export one project at a time.` : 'the file holds no project: export a project from Final Cut Pro as XML.' });
  const p = projects[0];
  const seq = p.children.find((c) => c.tag === 'sequence');
  const res = root.children.find((c) => c.tag === 'resources');
  const fmt = res?.children.find((c) => c.tag === 'format' && c.attrs.get('id') === seq?.attrs.get('format'));
  const dur = seq?.attrs.get('duration');
  let duration = null;
  try { duration = dur ? ratOf(readTv(dur)) : null; } catch { throw new Refusal({ field: 'base', fix: `the sequence's length is not an FCPXML time. ${NOT_FCPXML}` }); }
  // a project with no uid is known by its event's and its own name, kept as a hash: never shown
  const event = [...(function* up(el) { for (const c of el.children) { if (c === p) { yield el; return; } if (c.tag !== 'resources') yield* up(c); } })(root)].pop();
  const named = crypto.createHash('sha256').update(`${event?.attrs.get('name') ?? ''}\u0000${p.attrs.get('name') ?? ''}`).digest('hex').slice(0, 32);
  return { version, uid: p.attrs.get('uid') ?? null, named, saved: p.attrs.get('modDate') ?? null, duration, frame: fmt?.attrs.get('frameDuration') ?? null };
}

// A media file's cut0 asset id from the path a base names: the project's path itself, or, for a
// path in a folder that holds one of the project's files, the same file by its real path; null for a
// file cut0 does not have. A path in any other folder is never looked at on the disk (it may be on a
// volume or in a folder cut0 has no business reading). found: the asset ids it gave.
function labeller(paths) {
  const byPath = new Map(paths ?? []);
  const dirs = new Set([...byPath.keys()].map((p) => path.dirname(p)));
  let real = null;
  const memo = new Map();
  const found = new Set();
  const find = (src) => {
    let file;
    try { file = src.startsWith('file:') ? fileURLToPath(src) : src; } catch { return null; }
    if (byPath.has(file)) return byPath.get(file);
    if (!dirs.has(path.dirname(file))) return null;
    let r;
    try { r = fs.realpathSync.native(file); } catch { return null; }
    if (byPath.has(r)) return byPath.get(r);
    if (!real) { real = new Map(); for (const [p, a] of byPath) { try { real.set(fs.realpathSync.native(p), a); } catch { /* not on this disk now */ } } }
    return real.get(r) ?? null;
  };
  const label = (src) => { if (!memo.has(src)) { const a = find(src); memo.set(src, a); if (a) found.add(a); } return memo.get(src); };
  label.found = found;
  return label;
}

// The kept base's text: the file cut0 kept, unchanged since.
function baseText(job) {
  let buf;
  try { buf = fs.readFileSync(job.file); } catch { throw new Refusal({ field: 'base', fix: `the file of base ${job.base} is gone: export the timeline from Final Cut Pro again.` }, 410); }
  if (crypto.createHash('sha256').update(buf).digest('hex') !== job.sha256) throw new Refusal({ field: 'base', fix: `the file of base ${job.base} changed since cut0 kept it, so it is not used: export the timeline from Final Cut Pro again.` }, 409);
  return textOf(buf);
}

function work(job) {
  if (job.op === 'take') {
    const buf = Buffer.from(job.bytes);
    const text = small(textOf(buf));
    const timeline = timelineOf(text);
    const { count } = describe(text);
    return { sha256: crypto.createHash('sha256').update(buf).digest('hex'), bytes: buf.length, timeline, count };
  }
  const text = small(baseText(job));
  const held = new Set(job.opaque ?? []);
  const label = labeller(job.paths);
  const opts = { label, opaque: (a) => a === null || held.has(a) };
  // plays: the project's files the base plays, so the daemon can check their holds again
  if (job.op === 'list') { const { items, version } = describe(text, opts); return { items, version, plays: [...label.found] }; }
  const media = new Map(job.media ?? []);
  opts.media = (id) => media.get(id) ?? null;
  const made = job.op === 'edits' ? exportOver(text, job.edits, opts) : overVersion(text, job.ranges, opts);
  // the listing after the edits stays here: the daemon has no use for it, and it is the most to copy
  const { items: _items, ...info } = made.info;
  return { text: made.text, sha256: crypto.createHash('sha256').update(made.text).digest('hex'), edits: made.edits ?? job.edits, info, plays: [...label.found] };
}

// One job, here: { ok } with what it made, { refusal } with why not, or { error }.
export function runJob(job) {
  try { return { ok: work(job) }; } catch (e) {
    if (e instanceof Refusal) return { refusal: { problems: e.problems, status: e.status } };
    return { error: String(e?.stack ?? e) };
  }
}

let working = 0;
const waiting = [];
const next = () => { working--; const go = waiting.shift(); if (go) go(); };
// One job on a thread of its own once one is free: resolves to what it made, rejects with its
// Refusal, or with a Refusal when it takes longer than ms, more heap than heapMb, or too many wait.
export function onThread(job, { ms = EXPORT_MS, wait = WAIT_MS, heapMb = EXPORT_HEAP_MB } = {}) {
  return new Promise((resolve, reject) => {
    let w = null;
    let timer = null;
    let over = false;
    const end = (f, v) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      const i = waiting.indexOf(start);
      if (i >= 0) waiting.splice(i, 1);
      if (w) { w.removeAllListeners(); w.on('error', () => {}); w.terminate(); next(); }
      f(v);
    };
    const busy = (fix) => new Refusal({ field: 'base', fix }, 503);
    function start() {
      clearTimeout(timer);
      timer = setTimeout(() => end(reject, busy(`the timeline took longer than ${ms / 1000} s to work on: export a shorter project from Final Cut Pro, or export without a base.`)), ms);
      timer.unref?.();
      working++;
      w = new Worker(WORKER, { workerData: job, resourceLimits: { maxOldGenerationSizeMb: heapMb } });
      w.once('message', (r) => {
        if (r.ok) end(resolve, r.ok);
        else if (r.refusal) end(reject, new Refusal(r.refusal.problems, r.refusal.status));
        else end(reject, new Error(r.error));
      });
      w.once('error', (e) => end(reject, e.code === 'ERR_WORKER_OUT_OF_MEMORY' ? busy(`the timeline took more than ${heapMb} MB to work on: export a shorter project from Final Cut Pro, or export without a base.`) : e));
      w.once('exit', (code) => end(reject, new Error(`the export thread stopped with code ${code}`)));
    }
    if (working < MOST_EXPORTING) start();
    else if (waiting.length < MOST_WAITING) {
      waiting.push(start);
      timer = setTimeout(() => end(reject, busy(`exports over a base waited longer than ${wait / 1000} s for a turn: try again in a moment.`)), wait);
      timer.unref?.();
    }
    else end(reject, busy(`${MOST_EXPORTING} exports over a base are being made and ${MOST_WAITING} more wait: try again in a moment.`));
  });
}
