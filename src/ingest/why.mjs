// Why a step of ingest failed, kept as one short cause, and the plain words for it. Every place that
// says it says it from here: the folder's row and its right side in Settings, the status command, an
// asset's record, what the daemon prints when it starts and what `cut0 doctor` adds.
//
// A cause is one of:
//   a need of this Mac   ffmpeg, ffprobe, disk, macos, tools, extractor: the needs `cut0 doctor`
//                        lists, with its names and its fixes (needs.mjs)
//   the file or folder   denied (macOS does not let cut0 open it), closed (its permissions do not),
//                        gone, link (a link stands in its place), damaged, kind (a kind cut0 does
//                        not read)
//   a limit of this Mac  job-memory, job-time, job-programs: the step took more than a job may
//                        (Settings, This Mac) and was stopped; mac-memory: the Mac as a whole ran
//                        short, and it was the biggest job (heavy/gate.mjs); mac-pictures: it could not
//                        decode or make pictures just then, which says nothing of the clip: cut0 tries
//                        again by itself (backfill.mjs takeUpStopped); mac-busy: the same of any other
//                        reader, where the file reads by another way (second-look.mjs)
//   empty                a folder with nothing in it that cut0 reads
//   other                cut0 does not know: the tool's own words are kept with it
// It is kept on the job as `data.why`. What is true is looked at again each time it is said: a tool
// that is here now and a folder that opens now can be tried again, and nobody is told otherwise.
//
// No words here carry a path or a file name. The names of the files stand apart (`names`), and only
// the owner's own reads ask for them.
import fs from 'node:fs';
import path from 'node:path';
import { NEEDS, STEP_NEEDS, needSaid } from '../needs.mjs';
import { VIDEO_EXT, STILL_EXT, AUDIO_EXT } from '../media.mjs';
import { SET_IN, plainly } from '../heavy/job.mjs';
import { stillAt } from './place.mjs';
import { damagedIn } from '../damaged.mjs';

export const isNeed = (why) => typeof why === 'string' && Object.hasOwn(NEEDS, why);
export const FILE_WHYS = Object.freeze(['denied', 'closed', 'gone', 'link', 'damaged', 'kind']);
export const LIMIT_WHYS = Object.freeze(['job-memory', 'job-time', 'job-programs', 'mac-memory', 'mac-pictures', 'mac-busy']);
export const WHYS = Object.freeze([...STEP_NEEDS, ...FILE_WHYS, ...LIMIT_WHYS, 'other']);
// At most this many files are kept by name with a scan, and looked at again when it is told.
export const NAMES_MAX = 200;

// A capital at the start, but never on a program's own name.
export const cap = (s) => (/^(ffmpeg|ffprobe|macOS|python|cut0)/.test(s) ? s : s.charAt(0).toUpperCase() + s.slice(1));
export const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const sentence = (s) => { const t = cap(String(s).trim()); return /[.!?]$/.test(t) ? t : `${t}.`; };

// What stands between cut0 and a file (or, with dir, a folder) now; null when it opens. A link is
// not followed at its end, as no reader of cut0's follows one.
export function shutWhy(p, { dir = false } = {}) {
  try {
    if (dir) {
      const d = fs.opendirSync(p); try { d.readSync(); } finally { d.closeSync(); }
      return stillAt(p) ? null : 'link';
    }
    fs.closeSync(fs.openSync(p, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK | fs.constants.O_NOFOLLOW));
    return null;
  } catch (e) { return codeWhy(e?.code); }
}
export const codeWhy = (code) => (code === 'EPERM' ? 'denied' : code === 'EACCES' ? 'closed' : code === 'ELOOP' ? 'link' : ['ENOENT', 'ENOTDIR'].includes(code) ? 'gone' : null);

// ---------- the cause of a failure ----------

const DOCTOR = 'node bin/cut0.mjs doctor';
// The cause kept on a job that failed; one that failed before causes were kept has none.
export const whyOf = (job) => (WHYS.includes(job?.data?.why) ? job.data.why : 'other');

// A tool's own words with every path, link and file name taken out, for a failure cut0 has no cause
// for. A path may hold spaces, so it is taken to end only at a mark that ends one, or with the line:
// words may be lost with it, a path is not left.
const EXT = [...VIDEO_EXT, ...STILL_EXT, ...AUDIO_EXT].map((x) => x.slice(1)).join('|');
const NAMED = new RegExp(`[^\\s'"(),:]+\\.(?:${EXT})\\b`, 'gi');
export function scrub(text, names = []) {
  let out = String(text ?? '').split('\n').filter((l) => l.trim()).slice(0, 3).join('; ');
  for (const n of names) if (n) out = out.split(n).join('a file');
  return out
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"),]+/gi, 'a link')
    .replace(/(^|[\s'"(=[])~?\/[^/\s'"(),:;][^'"(),:;]*/g, '$1a file')
    .replace(NAMED, 'a file')
    .replace(/(['"])a file\1/g, 'a file')
    .replace(/a (file|link)(?=[([])/g, 'a $1 ')
    .replace(/\s+/g, ' ').trim().slice(0, 500);
}

const DAMAGED = /Invalid data found when processing input|moov atom not found|media may be damaged|a damaged index|file is damaged/i;
// What AVFoundation and ffmpeg say where the Mac's decoder or encoder refuses. A clip that is not to be decoded at all says the
// same: which of the two it is shows when it is tried again.
export const UNDECODED = /no frame of this movie could be decoded|\bcannot decode\b|could not open encoder|error while opening encoder|cannot (?:create (?:de)?compression session|prepare encoder)/i;
// Why a step failed: { why, error, saw }. `error` is the plain reason the job keeps, with no path;
// `saw` is the size and time of a damaged file, so that a good copy in its place is known as one.
// needs is what is asked about this Mac (ingest/needs.mjs), file the file the step read. A step that
// could not run because one before it failed (`after`, that job) has that one's cause. Of a step that
// was stopped at a limit, `saw` is that limit and what it took, so that a higher one is known as one.
export async function explain(e, { needs = null, file = null } = {}) {
  if (e?.over) {
    const why = LIMIT_OF[e.over.why];
    return { why, error: plainly(e), saw: { limit: e.over.limit, took: Math.round(e.over.took * 10) / 10 } };
  }
  // A folder's scan says it in its own words.
  if (e?.said) return { why: e.why, error: e.message };
  if (e?.after?.status === 'failed') return { why: whyOf(e.after), error: e.after.error || 'The task before it failed', ...(e.after.data?.saw ? { saw: e.after.data.saw } : {}) };
  const said = `${e?.stderr ?? ''}\n${e?.message ?? ''}`;
  const tool = e?.missing ?? e?.broken;
  const need = (why, how) => {
    const s = needs?.state(why) ?? null;
    const { say, fix } = s && !s.ready && !how ? s : needSaid(why, how);
    return { why, error: `${say}. Fix: ${fix}` };
  };
  if (/No space left on device/i.test(said) || e?.code === 'ENOSPC') return need('disk', 'missing');
  if (e?.need === 'extractor') {
    await needs?.look();
    for (const why of ['macos', 'tools']) if (needs?.state(why)?.ready === false) return need(why);
    if (e.missing) needs?.doubt('tools');
    if (e.missing) return need('tools', 'missing');
    return need('extractor', e.slow ? 'slow' : 'broken');
  }
  if (isNeed(tool)) needs?.doubt(tool);
  if (isNeed(tool)) return need(tool, e.missing ? 'missing' : 'broken');
  if (tool) return { why: 'other', error: `${tool} ${e.missing ? 'is missing' : 'does not run'}. Fix: ${DOCTOR}` };
  let why = FILE_WHYS.includes(e?.why) ? e.why : (file ? shutWhy(file) : null) ?? (typeof e?.syscall === 'string' && !e.syscall.startsWith('spawn') ? codeWhy(e.code) : null);
  if (!why && DAMAGED.test(said)) why = 'damaged';
  if (!why) {
    const words = scrub(e?.stderr || e?.problems?.map((p) => p.fix).join(' ') || e?.message, file ? [file, path.basename(file)] : []);
    return UNDECODED.test(said) ? { why: 'mac-pictures', error: `This Mac could not decode or make its pictures just then: ${words}` } : { why: 'other', error: words };
  }
  let saw = null;
  if (why === 'damaged' && file) { try { const st = fs.statSync(file); saw = { size: st.size, at: st.mtimeMs }; } catch { /* gone since */ } }
  return { why, error: `${ONE[why].line} Fix: ${ONE[why].fix}`, ...(saw ? { saw } : {}) };
}

// ---------- the words ----------

const ALLOW = 'System Settings > Privacy & Security > Files and Folders: allow the program cut0 runs in.';
const PERMIT = 'Change the permissions in Finder, Get Info.';
const is = (n) => (n === 1 ? 'is' : 'are');
const them = (n) => (n === 1 ? 'it' : 'them');
// Of one file, on its own record.
const ONE = {
  denied: { line: 'macOS did not let cut0 open its file.', fix: ALLOW },
  closed: { line: 'Its file cannot be opened: the permissions do not let cut0 read it.', fix: PERMIT },
  gone: { line: 'Its file is not where it was.', fix: 'Put it back.' },
  link: { line: 'A link is where its file was: it is not read.', fix: 'Put the file itself there.' },
  damaged: { line: 'Its file is damaged, or is no clip at all.', fix: 'Fetch the file again and put it in its place.' },
  kind: { line: 'Its file is of a kind cut0 does not read.', fix: 'Put a copy in the folder as MP4, MOV, JPEG or WAV.' },
};
// Of steps that were stopped at a limit: `because` says why, where they themselves are the reason, and
// `now` what is put right.
const LIMIT_OF = { memory: 'job-memory', time: 'job-time', processes: 'job-programs', mac: 'mac-memory' };
const change = (name) => `Change ${name} in Settings, This Mac.`;
const LIMIT = {
  'job-memory': { because: 'took too much memory', fix: change(SET_IN.memory), now: 'A job may take more memory now' },
  'job-time': { because: 'took too long', fix: change(SET_IN.time), now: 'A job may run longer now' },
  'job-programs': { because: 'ran too many programs at once', fix: null, now: null },
  'mac-memory': { because: null, mac: 'was running out of memory', fix: null, now: 'This Mac was running out of memory then' },
  'mac-pictures': { because: null, mac: 'could not decode or make pictures just then', fix: null, now: 'This Mac could not decode or make pictures then' },
  'mac-busy': { because: null, mac: 'had too much to do to read the file just then', fix: null, now: 'This Mac had too much to do then' },
};
// Of a folder as a whole.
const FOLDER = {
  denied: { row: 'Folder closed', line: 'macOS did not let cut0 read the folder.', fix: ALLOW },
  closed: { row: 'Folder closed', line: 'The folder\'s permissions do not let cut0 read it.', fix: PERMIT },
  gone: { row: 'Folder not there', line: 'The folder is not there any more.', fix: 'Put it back.' },
  link: { row: 'Folder is a link now', line: 'The folder, or one above it, is a link now: what it leads to is not read.', fix: 'Put the folder itself back, or add the folder it leads to.' },
};
export const folderSaid = (why) => FOLDER[why] ?? null;
// Of so many files and folders: x names them ("2 folders and 1 file"), n is how many.
const MANY = {
  denied: { row: (x) => `${x} closed`, line: (x) => `macOS did not let cut0 open ${x}.`, fix: () => ALLOW, now: (x) => `${cap(x)} can be opened now.` },
  closed: { row: (x) => `${x} closed`, line: (x) => `${cap(x)} cannot be opened: the permissions do not let cut0 read.`, fix: () => PERMIT, now: (x) => `${cap(x)} can be opened now.` },
  gone: { row: (x) => `${x} not there`, line: (x, n) => `${cap(x)} ${is(n)} not where ${n === 1 ? 'it was' : 'they were'}.`, fix: (n) => `Put ${them(n)} back.`, now: (x, n) => `${cap(x)} ${is(n)} back.` },
  link: { row: (x) => `${x} now a link`, line: (x, n) => `${cap(x)} ${is(n)} a link now: ${n === 1 ? 'it is' : 'they are'} not read.`, fix: (n) => (n === 1 ? 'Put the file itself there.' : 'Put the files themselves there.'), now: (x) => `${cap(x)} can be opened now.` },
  damaged: { row: (x) => `${x} damaged`, line: (x, n) => `${cap(x)} ${is(n)} damaged, or no clip at all.`, fix: (n) => (n === 1 ? 'Fetch it again and put it in its place.' : 'Fetch them again and put them in their place.'), now: (x) => `${cap(x)} changed since.` },
  kind: { row: (x) => `${x} not read`, line: (x, n) => `${cap(x)} ${is(n)} of a kind cut0 does not read.`, fix: (n) => `Put ${n === 1 ? 'a copy' : 'copies'} in the folder as MP4, MOV, JPEG or WAV.` },
};
const EMPTY = { row: 'Nothing read in', line: 'No clips, stills or sound were found in the folder.', fix: 'Put clips, stills or sound in it.' };

// A problem in whole sentences, with its fix.
export const problemSaid = (p) => `${[p.line, p.said].filter(Boolean).join(' ')}${p.fix ? ` Fix: ${/[.!?]$/.test(p.fix) ? p.fix : `${p.fix}.`}` : ''}`;

// The reason an asset's record gives for one of its jobs that failed, as things stand now, or null.
// look is createStepLook's: what stands in the way of the step now.
const ONE_NOW = { denied: 'Its file can be opened now', link: 'Its file can be opened now', closed: 'Its file can be opened now', gone: 'Its file is back', damaged: 'Its file changed since' };
export function jobReason(job, { look, needs = null }) {
  if (job?.status !== 'failed') return null;
  const { why, ready } = look({ why: whyOf(job), ref: job.ref, saw: job.data?.saw ?? null });
  if (ready) return { why, ready, line: `${cap(isNeed(why) ? NEEDS[why].now : ONE_NOW[why] ?? LIMIT[why].now)}: it can be tried again.`, fix: null };
  if (isNeed(why)) {
    const { say, fix } = needs?.state(why) ?? needSaid(why);
    return { why, ready, line: sentence(say), fix };
  }
  return { why, ready, ...(ONE[why] ?? otherSaid(job.error)) };
}

// What is said of a failure cut0 has no cause for: the words kept, and the fix when they name one.
function otherSaid(error) {
  const [said, fix = null] = scrub(error).split(' Fix: ');
  return { line: said ? sentence(said) : 'The reason was not kept.', fix };
}

// ---------- what is wrong in a folder, or in a whole project ----------

// The problems of a folder, gathered by cause, the first one the one to fix first. Each is
//   { why, ready, again, fault, steps, files, folders, row, say, line, said, fix, now, names }
//   ready   what stopped it is put right now: it can be tried again
//   again   trying again now may work: what is ready, a build that has its tools, a full disk, what
//           has no known cause, and a folder to look through again
//   fault   something went wrong; false for files of a kind cut0 does not read and for a folder with
//           nothing in it, where nothing failed
//   row     a few words for the folder's row; `say` the same of a need of this Mac in its whole words
//   line    one sentence, `said` the tool's own words where cut0 has none, `fix` the step that fixes it
//   now     for what is ready: what was put right, in a few words ("ffmpeg is here")
//   names   the files, relative to the folder: for the owner only, never through the door
const ORDER = [...STEP_NEEDS, ...LIMIT_WHYS, 'denied', 'closed', 'gone', 'link', 'damaged', 'empty', 'other', 'kind'];
const NO_FAULT = new Set(['kind', 'empty']);
const ALWAYS = new Set(['disk', 'other', 'kind', 'damaged', 'empty', 'job-programs', 'mac-pictures', 'mac-busy']);
export function createTally({ needs = null } = {}) {
  const groups = new Map();
  const at = (why, ready) => {
    const key = `${why}${ready ? ':ready' : ''}`;
    if (!groups.has(key)) groups.set(key, { why, ready, steps: 0, files: 0, folders: 0, refs: new Set(), names: new Set(), said: new Map(), words: null });
    return groups.get(key);
  };
  return {
    // So many steps, files and folders of one cause. ref counts a file once, however many steps it has.
    add(why, ready, { steps = 0, files = 0, folders = 0, ref = null, name = null, said = null } = {}) {
      const g = at(why, ready);
      g.steps += steps;
      g.files += files;
      g.folders += folders;
      if (ref !== null) g.refs.add(ref);
      if (name) g.names.add(name);
      if (said) g.said.set(said, (g.said.get(said) ?? 0) + 1);
    },
    // The folder itself, in words of its own.
    whole(why, ready, words) { at(why, ready).words = words; },
    list() {
      const rank = (g) => (g.ready ? 0 : 1 + ORDER.indexOf(g.why));
      return [...groups.values()].sort((x, y) => rank(x) - rank(y)).map((g) => ({
        why: g.why, ready: g.ready, again: g.ready || ALWAYS.has(g.why) || needs?.mayWork(g.why) === true, fault: !NO_FAULT.has(g.why),
        steps: g.steps, files: g.files + g.refs.size, folders: g.folders, said: null, fix: null, now: null, ...told(g, needs), names: [...g.names],
      }));
    },
  };
}

const since = (now) => cap(now).replace(/( now)?\.?$/, '');
const lower = (say) => (/^[A-Z][a-z]/.test(say) ? say.charAt(0).toLowerCase() + say.slice(1) : say);
function told(g, needs) {
  if (g.words) return g.words;
  const files = g.files + g.refs.size;
  const things = [g.folders ? count(g.folders, 'folder') : null, files ? count(files, 'file') : null].filter(Boolean).join(' and ');
  const first = g.folders ? count(g.folders, 'folder') : count(files, 'file');
  const steps = count(g.steps, 'task');
  const n = g.folders + files;
  if (isNeed(g.why)) {
    const what = [g.steps ? steps : null, g.files ? count(g.files, 'file') : null].filter(Boolean).join(' and ');
    if (g.ready) return { row: `${g.steps ? steps : first} to try again`, line: `${cap(what)} can be tried again: ${NEEDS[g.why].now}.`, now: since(NEEDS[g.why].now) };
    const state = needs?.state(g.why);
    const { say, row = say, fix } = state && !state.ready ? state : needSaid(g.why);
    return { row, say, line: `${cap(what)} ${g.steps ? 'failed' : g.files === 1 ? 'was not read' : 'were not read'}: ${lower(say)}.`, fix };
  }
  if (Object.hasOwn(LIMIT, g.why)) {
    const { because, mac, fix, now } = LIMIT[g.why];
    const [be, they] = g.steps === 1 ? ['was', 'it'] : ['were', 'they'];
    if (g.ready) return { row: `${steps} can run again`, line: `${steps} can run again.`, now };
    return { row: `${steps} stopped`, line: `${steps} ${be} stopped because ${because ? `${they} ${because}` : `this Mac ${mac}`}.`, fix };
  }
  if (g.why === 'other') {
    // The words said most often; the others stand on each clip's record.
    const top = [...g.said].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null;
    const { line, fix } = top ? otherSaid(top) : { line: null, fix: null };
    return { row: g.steps ? `${steps} failed` : `${first} not read`, line: `${cap([g.steps ? `${steps} failed` : null, n ? `${things} could not be read` : null].filter(Boolean).join(' and '))}.`, said: line, fix };
  }
  const w = MANY[g.why];
  if (g.ready) return { row: `${first} to try again`, line: w.now(things, n), now: since(w.now(things, n)) };
  return { row: w.row(first), line: w.line(things, n), fix: w.fix(n) };
}

// What a folder's newest scan left out, into a tally. `shut` looks at a file or folder (shutWhy); with
// none, or for a scan whose folder is not given, the disk is not looked at.
export function tallyScan(tally, scan, { folder = null, needs = null, shut = shutWhy } = {}) {
  const d = scan?.data ?? {};
  const n = (k) => Number(d[k]) || 0;
  const look = folder && shut ? shut : null;
  if (scan?.status === 'failed') {
    const why = d.why ?? null;
    const now = look ? look(folder, { dir: true }) : FOLDER[why] ? why : null;
    if (FOLDER[now]) return tally.whole(now, false, FOLDER[now]);
    if (isNeed(why)) return tally.add(why, needs?.state(why)?.ready === true, { files: Math.max(1, n('failed')) });
    if (FOLDER[why]) {
      const now = why === 'gone' || why === 'link' ? 'The folder is back.' : 'The folder can be opened now.';
      return tally.whole(why, true, { row: 'Folder to try again', line: now, now: since(now) });
    }
    return tally.whole('other', false, { row: 'Could not be read', line: 'The folder could not be read.', ...said(scan.error) });
  }
  if (scan?.status !== 'done') return undefined;
  // The files and the folders inside it that it could not read, one by one while they are named.
  const left = Array.isArray(d.left) ? d.left : [];
  const rest = { files: n('failed'), folders: n('closed') };
  for (const x of left) {
    if (!x || typeof x.name !== 'string') continue;
    const of = x.folder ? 'folders' : 'files';
    rest[of] -= 1;
    const p = folder ? path.join(folder, x.name) : null;
    const now = look ? look(p, { dir: !!x.folder }) : OPENS.has(x.why) ? x.why : null;
    // One taken out of the folder since is not in the way any more.
    if (now === 'gone') continue;
    const why = now ?? (FILE_WHYS.includes(x.why) ? x.why : 'other');
    const ready = !now && (why === 'damaged' ? !!look && changed(p, x.saw) : OPENS.has(why));
    tally.add(why, ready, { [of]: 1, name: x.name, ...(why === 'other' ? { said: x.said } : {}) });
  }
  // Those past the names kept, and those of a scan made before names were kept.
  if (rest.files > 0) tally.add('other', false, { files: rest.files });
  if (rest.folders > 0) tally.add('closed', false, { folders: rest.folders });
  if (n('kinds')) tally.add('kind', false, { files: n('kinds') });
  for (const name of Array.isArray(d.kind_names) ? d.kind_names : []) tally.add('kind', false, { name });
  if (d.files === 0 && !n('closed') && !n('kinds')) tally.whole('empty', false, EMPTY);
  return undefined;
}
const OPENS = new Set(['denied', 'closed', 'gone', 'link']);
const said = (error) => { const { line, fix } = otherSaid(error); return { said: line, fix }; };
export function changed(file, saw) {
  try { const st = fs.statSync(file); return !!saw && (st.size !== saw.size || st.mtimeMs !== saw.at); } catch { return false; }
}

const under = (folder) => { const base = folder.endsWith(path.sep) ? folder : folder + path.sep; return [base, `${base.slice(0, -1)}0`]; };
// The newest step of each kind on each file of a project (or on the files under one folder) that
// failed: an older failure with a newer run after it is not held against the file.
export function failedSteps(store, project, folder = null) {
  const probe = store.db.prepare("SELECT 1 FROM jobs WHERE project = ? AND status = 'failed' AND kind <> 'scan' LIMIT 1");
  if (typeof probe?.get === 'function' && !probe.get(project)) return [];
  const inFolder = folder ? 'AND j.ref IN (SELECT asset FROM asset_paths WHERE project = ? AND path >= ? AND path < ?)' : '';
  // IS, not an OR over what is null: only so are the steps of this one file looked up, not all steps of its kind for each that failed.
  return store.db.prepare(`SELECT j.id, j.ref, j.kind, j.error, json_extract(j.data, '$.why') AS why, json_extract(j.data, '$.saw') AS saw FROM jobs j
    WHERE j.project = ? AND j.status = 'failed' AND j.kind <> 'scan' ${inFolder}
      AND NOT EXISTS (SELECT 1 FROM jobs k WHERE k.kind = j.kind AND k.ref IS j.ref AND k.project = j.project AND k.id > j.id)
    ORDER BY j.id`)
    .all(project, ...(folder ? [project, ...under(folder)] : []))
    .map((r) => ({ ...r, why: WHYS.includes(r.why) ? r.why : 'other', saw: r.saw ? JSON.parse(r.saw) : null }));
}
// Whether what stopped a step is put right now, and what stands in its way now: { why, ready, file }.
// One look per file, NAMES_MAX files at most: past those, what was kept is said.
export function createStepLook(store, project, { folder = null, needs = null, shut = shutWhy } = {}) {
  const seen = new Map();
  const [from, to] = folder ? under(folder) : [null, null];
  const fileOf = (ref) => {
    if (seen.has(ref)) return seen.get(ref);
    const paths = /^a[0-9a-f]{16}$/.test(ref ?? '') ? store.assetPaths(ref, project).map((p) => p.path).filter((p) => p.startsWith('/') && (!folder || (p >= from && p < to))) : [];
    const looks = seen.size < NAMES_MAX ? paths.map((p) => ({ path: p, now: shut ? shut(p) : null })) : [];
    const best = looks.find((x) => !x.now) ?? looks[0] ?? (paths.length ? { path: paths[0], now: undefined } : null);
    seen.set(ref, best);
    return best;
  };
  return (step) => {
    if (isNeed(step.why)) return { why: step.why, ready: needs?.state(step.why)?.ready === true, file: null };
    if (LIMIT_WHYS.includes(step.why)) return { why: step.why, ready: needs?.raised?.(step.why, step.saw) === true, file: null };
    if (step.why === 'other' || step.why === 'kind') return { why: step.why, ready: false, file: step.why === 'kind' ? fileOf(step.ref)?.path ?? null : null };
    const f = fileOf(step.ref);
    if (!f || f.now === undefined) return { why: step.why, ready: false, file: f?.path ?? null };
    if (f.now) return { why: f.now, ready: false, file: f.path };
    return { why: step.why, ready: step.why === 'damaged' ? changed(f.path, step.saw) : true, file: f.path };
  };
}
export function tallySteps(tally, store, project, { folder = null, needs = null, shut = shutWhy } = {}) {
  const look = createStepLook(store, project, { folder, needs, shut });
  for (const s of failedSteps(store, project, folder)) {
    const { why, ready, file } = look(s);
    const ofFile = FILE_WHYS.includes(why);
    tally.add(why, ready, { steps: 1, ...(why === 'other' ? { said: s.error } : {}), ...(ofFile ? { ref: s.ref, name: file ? (folder ? path.relative(folder, file) : path.basename(file)) : null } : {}) });
  }
  // Those with some seconds of the picture gone: no step failed on them.
  const at = folder ? under(folder) : null;
  for (const [id, x] of damagedIn(store, project)) {
    if (!x.spans) continue;
    const file = store.assetPaths(id, project).map((p) => p.path).find((p) => p.startsWith('/') && (!at || (p >= at[0] && p < at[1])));
    if (file) tally.add('damaged', false, { ref: id, name: folder ? path.relative(folder, file) : path.basename(file) });
  }
}
