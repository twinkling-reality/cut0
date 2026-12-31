// Work folders: cut0 follows, read only, the folders the owner switched on (settings.mjs). A
// version file an agent saves there (version-file.mjs) and the preview movie beside it become a
// version of its part within seconds, with no call from the agent: cut0 collects.
//
// What is written, all of it as events:
//   - the version, once, as a branch on the part it names (the same record a door write makes),
//     by the session that wrote the file when the Claude Code connector kept that write, else by
//     the work folder itself. A file that names none of the film's parts gets one of that name,
//     made for it (own-parts.mjs), so that what was saved can be looked at; one saved long ago
//     waits instead, listed as unplaced, until a part of that name exists.
//   - each state of the file, as a run of cut0.work-folder with one observation
//     (work_folder.version, class N: it holds file and clip names, so it never leaves cut0). The
//     newest one is what the reads show; the older ones are the version's history.
//
// What is never written: what plays in the film (only the owner picks), and anything in the
// folder (it is opened for reading only, links are never followed).
//
// What is worked out at each read and never written: the version before a version, which of its
// shots are new, the same, adjusted, trimmed or moved (changes.mjs), the shots that are gone, the
// reasons a shot takes over from the version before when its own file gives none, which titles
// and rendered pieces appeared, went or moved (extras.mjs), and what the checker finds in the
// edit table the file names (checks.mjs).
//
// What is done for each movie, in the background and one movie at a time: the export checks
// (checks.mjs), once, and the comparison with the movie of the version before (compare.mjs),
// again whenever either movie or what the two files say has changed. Their results are kept with
// the movie in the state. A version's movie is announced as ready on the owner's stream only
// when both have ended.
//
// State (data/work-folders/state.json): the size, time and hash of each file read, so a restart
// reads nothing twice, and what is known of each movie. Lost, or not of this database any more, as
// after an older backup was put in its place (../read-marks.mjs), it is rebuilt from the folders and
// the log with no second version.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Refusal, checkProjectId, requestMeta, extractorActor } from '../refusal.mjs';
import { openRegularNoFollow, writeFileAtomic } from '../io-safe.mjs';
import { marksOf, signedText, whole } from '../read-marks.mjs';
import { inspect, remuxable, makeRemux, makeProxy, serveFile, jobSignalNow, withQos } from '../media.mjs';
import { openGate } from '../heavy/gate.mjs';
import { plainly } from '../heavy/job.mjs';
import { pathField } from '../redact.mjs';
import { keyIn } from '../own-keys.mjs';
import { FILE_STATE, versionShotsOf } from '../version-shots.mjs';
import { shownIn, HIDDEN } from '../reasons.mjs';
import { NO_LINE, noReason, reasonOf } from '../says-why.mjs';
import { createProjectContext, filmForReader, filmNow } from '../compare.mjs';
import { loadShotSignals, computeActionFrame, computeShotCrop, changeSaid, withTechniques } from '../shots.mjs';
import { kindsOf } from '../preview-plan.mjs';
import { differences } from '../techniques.mjs';
import { filmTimes, knowsSound, techniquesInFile } from '../version-techniques.mjs';
import { folderNameOf } from '../claude-code/places.mjs';
import { seconds } from '../time.mjs';
import { SOURCE, previewId, validateWorkFolder, readSwitches } from './settings.mjs';
import { CHANGED, stillAt } from '../ingest/place.mjs';
import { LIST_EXT, MAX_DEPTH, MAX_FILE_BYTES, TABLE_EXT, nameKey, safeText, readVersion, createLook, plainFile, namedPreview, stemOf } from './version-file.mjs';
import { begunIn } from './begun.mjs';
import { SENT_NOTE, filmFolder, isIgnoredPath, listSentFilms, partNamed, readProjectFormat, readFilmManifest } from './project-format.mjs';
import { FILM, sceneKey } from '../scenes.mjs';
import { SHOWN, matchShots, changesOf, removedOf, steady } from './changes.mjs';
import { listChanges, titleKey, pieceKey } from './extras.mjs';
import { createOwnParts } from './own-parts.mjs';
import { LIST_FIELDS, createEditLists } from './edit-lists.mjs';
import { createMomentLists, readMoments } from './moment-lists.mjs';
import { inPlay } from './edit-names.mjs';
import { parseEditTableTsv } from '../edit-table-parse.mjs';
import { mixAgainst, mixOf } from '../list-differs.mjs';
import { MAX_TABLE_BYTES, createChecks } from './checks.mjs';
import { askOf, runCompare, soundSaid, countsOf, flaggedOf, withWords, compareLine, compareProblems } from './compare.mjs';

export const OBSERVATION = FILE_STATE;
const ACTOR = extractorActor('work-folder', 'cut0-work-folder', '1');
const TOOL = { tool: 'work-folder', version: '1' };
const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const NONE_LINE = 'cut0 does not have this piece';
// How many versions and problems the live stream names; the rest are in the board read.
const STREAM_LIST = 20;
// Whether a shot has a length: an unusable one may carry no in and out.
const timed = (s) => typeof s.in === 'number' && typeof s.out === 'number';
const TYPE_LINE = (as) => `matched by its name: the file says ${as.named}, and cut0 holds this clip as ${as.held}`;
// How much of a shot its still is asked for: its first picture is what is shown.
const STILL_S = 0.5;
const MORE_LINE = 'more than one clip in cut0 answers to this name, so none was picked';
// A movie whose only fault is where its index sits still plays as it is: the board asks for it in ranges.
const PLAYS_AS_IT_IS = new Set(['MP4 index at the end']);
const WRITE_TOOLS = ['Write', 'Edit', 'MultiEdit'];
// What a shot says about how it is cut against its neighbours.
const BY_NEIGHBOURS = new Set(['method', 'join']);
// The reader's own number: a file read by an older reader is read once more, so that what a newer
// reader takes from it (a shot's liked, what is inside a rendered piece, its sound) reaches its version.
export const READER = 8;
// The same of an edit list.
const LIST_READER = 7;
// How long the files wait for the chats to be read again first.
const CHATS_FIRST_MS = 2 * 60 * 1000;
// What a version file may give as lists in the version's own clock, kept as the file gives them.
const LISTS = ['titles', 'pieces', 'meant'];

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const round6 = (x) => Math.round(x * 1e6) / 1e6;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const versionId = (root, rel) => `wf${sha(`${root}\0${rel}`).slice(0, 12)}`;
export { previewId };
// One film in more than one size has one name, however it is written.
const SIZES = /-(?:phone|play|full)$/i;
const filmKey = (name) => String(name).normalize('NFC').replace(SIZES, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
const WRITTEN_MS = 10000; // a movie nothing was added to for so long is finished

export function createWorkFolders({
  store, dataDir, keyDir = null, previews = null, log = () => {}, everyMs = 2000, settleMs = 250,
  maxDepth, maxEntries, now = () => Date.now(), onChange = null, places = null, heavy = openGate, songs = null,
}) {
  const dir = path.join(dataDir, 'work-folders');
  const stateFile = path.join(dir, 'state.json');
  const playDir = path.join(dir, 'previews');
  const db = store.db;
  const switches = { folders: new Map(), last: 0 };
  // files: path -> { size, mtime, hash, id?, problem? }; previews: version id -> what plays.
  let state = { v: 1, files: {}, previews: {} };
  const marks = marksOf(db, 'work-folders');
  const began = now();
  let dirty = false;
  let ver = 0;
  let timer = null;
  let stopping = false;
  let busy = false;
  // What each version plays, from the log (version-shots.mjs), and the newest state of each file
  // there: id -> { ...value, time, revisions }.
  const states = versionShotsOf(store);
  const { versions, clipMatch, clipOf, matched, projectsOf, rateFor, placeOf } = states;
  const parts = createOwnParts({ store, versions, tool: TOOL, now });
  // Where the film of a followed folder is made: there, or in a folder inside it that an agent began it in, as the last look found
  // them (root -> their paths in it). And how its lists lie there.
  const filmDirs = new Map();
  const filmIn = (root, project) => filmFolder(store, project, root, filmDirs.get(root) ?? null);
  const formatIn = (root, project) => { const at = filmIn(root, project); return { at, fmt: readProjectFormat(at, store, project) }; };
  // Whether a path in a followed folder is no part of the film: inside the folder the film is made in, by how that one is laid out.
  const ignoredIn = (root, project) => {
    const { at, fmt } = formatIn(root, project); if (at === root) return (rel) => isIgnoredPath(rel, fmt);
    const outer = readProjectFormat(root, store, project); const under = `${path.relative(root, at)}${path.sep}`;
    return (rel) => (rel.startsWith(under) ? isIgnoredPath(rel.slice(under.length), fmt) : isIgnoredPath(rel, outer));
  };
  const editLists = createEditLists({ store, states, parts, filesNow: () => state.files, now, filmIn,
    record: (sw, root, rel, id, v, hash, make) => record(sw, root, path.join(root, rel), rel, id, v, hash, make), observe: observeOnce });
  const momentLists = createMomentLists({ db, observe: observeOnce });
  // The lists that stand for a version a file gives, with the names of its clips as they have them.
  states.listsFrom({
    mark: () => ver,
    of: (folder) => Object.entries(state.files).filter(([file, x]) => x.cut && file.startsWith(folder + path.sep)).map(([file, x]) => ({ file, version: x.id, stamp: x.hash, shots: x.cut })),
  });
  states.timesFrom({ savedOf: (x) => state.files[path.join(x.folder, x.file)]?.mtime ?? null, savedAt: editLists.savedAt, mark: () => ver });
  let revision = 0;
  const folderProblems = new Map();
  // What was found in each folder, kept from look to look (version-file.mjs createLook).
  const looks = new Map();
  const ignores = new Map(); // root -> whether a path in it is no part of the film, as of the last look
  const begun = new Map(); // a folder: what its agents are making of its parts now, as one text
  const jobs = new Map();
  const checks = createChecks({ store });
  // The edit table each version names, as last read: id -> { file, size, mtime, parsed }, or
  // { gone: true }, or { unread: why }. Held in memory only: read again after a restart.
  const tables = new Map();
  // Which of a version's rendered pieces are in its folder: id -> { key, found: [path or null] }.
  const pieceFiles = new Map();
  // Every file is to be read once more: the state is not of this database. null: there is no state, so
  // only when the log holds versions from files.
  let again = null;
  // Stops a movie check that is running when cut0 stops.
  let stopper = new AbortController();

  try {
    const s = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    if (s && s.v === 1 && s.files && typeof s.files === 'object') {
      again = !whole(s) || !marks.fits(s.mark);
      state = { v: 1, files: again ? {} : s.files, previews: s.previews && typeof s.previews === 'object' ? s.previews : {} };
    }
  } catch { /* none yet, or unreadable: rebuilt from the folders and the log */ }
  // A movie made ready is found by its name in this data folder, also when the folder was moved.
  for (const [id, p] of Object.entries(state.previews)) {
    if (!p?.made) continue;
    const here = path.join(playDir, path.basename(p.made));
    if (here === p.made) continue;
    if (fs.existsSync(here)) p.made = here; else delete state.previews[id];
  }
  // One movie has one copy, however many versions play it; an older cut0 made each version its own.
  const copyOfMovie = new Map();
  for (const p of Object.values(state.previews)) {
    if (!p?.made || p.status !== 'ready') continue;
    const movie = `${p.file}\0${p.size}\0${p.mtime}`;
    if (!copyOfMovie.has(movie)) copyOfMovie.set(movie, p.made);
    else if (p.made !== copyOfMovie.get(movie)) { p.made = copyOfMovie.get(movie); dirty = true; }
  }
  const making = new Map();
  // A copy no version plays any more goes, and what was left of one that cut0 stopped in the middle of.
  function sweep() {
    if (making.size) return;
    const used = new Set(Object.values(state.previews).map((p) => p?.made && path.basename(p.made)));
    let names = [];
    try { names = fs.readdirSync(playDir); } catch { return; }
    for (const f of names) if (/^wf[0-9a-f]{12}-/.test(f) && !used.has(f)) try { fs.rmSync(path.join(playDir, f), { force: true }); } catch { /* the next time */ }
  }
  if (copyOfMovie.size) sweep();

  function save() {
    if (!dirty) return;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    marks.write((mark) => writeFileAtomic(stateFile, signedText({ ...state, mark }), { mode: 0o600 }));
    dirty = false;
  }
  // Before every file is read once more, as after an older backup was put in the place of the
  // database. The chats that are followed are read first, for a while at most: their calls say who
  // wrote a file. With nothing to read again, or no chat followed, nothing waits. What
  // was found on the movie of a version that the log does not hold is found again.
  function ready() {
    again ??= versions.size > 0;
    if (!again) return true;
    if (places?.readUp?.() === false && now() - began < CHATS_FIRST_MS) return false;
    for (const [id, p] of Object.entries(state.previews)) {
      if (versions.get(id)?.branch || !(p?.checks || p?.compare)) continue;
      const { checks: _checks, compare: _compare, ...rest } = p;
      state.previews[id] = rest;
      dirty = true;
    }
    again = false;
    return true;
  }
  const changed = () => { ver++; dirty = true; };
  // Whoever listens (the owner's live stream) is told once after a look that changed something.
  let told = 0;
  function tell() {
    if (ver === told) return;
    told = ver;
    try { onChange?.(); } catch (e) { log(`work folders: ${String(e?.message ?? e).slice(0, 200)}`); }
  }

  // ---------- the owner's switch ----------

  // A folder may be named by its Claude Code name: places (the Claude Code connector's, handed in
  // by the daemon) says where that folder is. With none handed in, a name is refused as one cut0
  // knows no place for. The path goes into the switch only, as a typed one does: never into a
  // read or a refusal.
  // fresh: the film is made by the same act (setup/offers.mjs).
  function switchDraft(input, request, { fresh = false } = {}) {
    const c = validateWorkFolder(input, { keep: [dataDir, keyDir], placeOf: (name) => places?.placeOf(name) ?? null });
    if (!fresh) store.needProject(c.project);
    return {
      kind: 'connector', project: c.project, ref: null, about: null, class: 'N', payload: { ...c, request: requestMeta(request) },
      // As it is written: still the folder the owner said yes to, and still one cut0 follows.
      check: () => {
        if (!c.on) return;
        if (fs.existsSync(c.folder) && !stillAt(c.folder)) throw new Refusal({ field: 'folder', fix: CHANGED }, 409);
        validateWorkFolder({ project: c.project, folder: c.folder, on: true }, { keep: [dataDir, keyDir] });
      },
    };
  }
  store.ownerOp('work_folder', (input, request) => switchDraft(input, request));

  // ---------- the log ----------

  function sync() {
    states.sync();
    if (states.revision() !== revision) { revision = states.revision(); ver++; }
  }

  function observeOnce(project, value, name = OBSERVATION) {
    const run = store.startRun(ACTOR, project, { params: { version: value.id, ...(value.hash ? { hash: value.hash } : {}) } });
    store.observe(run, [{ name, value, class: 'N' }]);
    sync();
  }
  const revise = (project, value) => observeOnce(project, value);

  // ---------- matching, on the owner's side ----------

  // Whether a folder holds another one, or is inside it; any folder does where none is asked for.
  const near = (folder, under) => !under || folder === under || folder.startsWith(under + path.sep) || under.startsWith(folder + path.sep);
  // The part of the version an agent made of this file, when the file itself names no part of the film.
  // was: the version it was before, in a part made for it, when the agent took it out of there.
  const srcOf = (id, was = null) => `${SOURCE}:${id}${was ? `:${was}` : ''}`;
  function madeOf(project, id, was = null) {
    const made = db.prepare('SELECT scene FROM branches WHERE project = ? AND src = ?').get(project, srcOf(id, was));
    const part = made && store.sceneRows(project).find((r) => r.id === made.scene && r.status === 'live');
    return part ? { id: part.id, name: part.name } : null;
  }

  // The Final Cut project a version is: the one the file names (fcp), else one named as the version.
  function tieOf(project, v) {
    const list = projectsOf(project);
    const named = list.filter((x) => typeof x.name === 'string' && x.name);
    const want = v.fcp ? [v.fcp] : [`${v.part} ${v.version}`, v.title].filter(Boolean);
    for (const w of want) {
      const hits = named.filter((x) => nameKey(x.name) === nameKey(w));
      if (hits.length === 1) return { sequence: hits[0].sequence, name: hits[0].name, length: hits[0].length };
    }
    return null;
  }

  // Who wrote a file: the lane of the Claude Code session whose kept write names it, or null.
  let tagKey;
  function writerOf(paths) {
    if (tagKey === undefined) {
      try {
        const k = Buffer.from(fs.readFileSync(path.join(dataDir, 'claude-code', 'tag.key'), 'utf8').trim(), 'hex');
        tagKey = k.length === 32 ? k : null;
      } catch { tagKey = undefined; return null; }
    }
    if (!tagKey) return null;
    const tags = [...new Set(paths)].map((p) => pathField(p, tagKey).tag);
    const row = db.prepare(`SELECT lane FROM calls WHERE via = 'claude-code' AND tool IN (${WRITE_TOOLS.map(() => '?').join(',')})
      AND json_extract(args, '$.file_path.tag') IN (${tags.map(() => '?').join(',')}) AND lane IS NOT NULL ORDER BY id DESC LIMIT 1`).get(...WRITE_TOOLS, ...tags);
    return row?.lane ?? null;
  }

  // ---------- one file ----------

  // What a version file carries of how it came to be, kept as the file gives it.
  const TRIED = ['from_version', 'from_list', 'asked'];
  const triedOf = (v) => Object.fromEntries(TRIED.filter((k) => v[k]).map((k) => [k, v[k]]));
  // The version it was tried from: by its id in cut0, else by the list it names. root: its folder, where it is not kept yet.
  function triedFrom(project, v, root = v.folder) {
    if (v.from_version) { const b = store.getBranch(v.from_version); if (b?.project === project) return [...versions.values()].find((x) => x.branch === b.id) ?? { branch: b.id }; }
    const at = v.from_list && root ? state.files[path.resolve(root, v.from_list)]?.id : null;
    const x = at ? versions.get(at) : null;
    return x?.branch && x.project === project ? x : null;
  }
  // The version as a branch on its part: { id, scene }. Refused (a Refusal) when the store refuses it.
  // scene: one of the film's, or only a name, for a part this version makes. source: what it is known by
  // there: its id, with what it was before once it stood in another part.
  function branchFor(project, id, v, shots, scene, tie, by, source = id, root) {
    // Its title is read by every agent of the film, so a part's name the owner keeps private is not in it.
    const title = scene.id && store.sceneRow(project, scene.id)?.class === 'P' ? v.version : `${scene.name} ${v.version}`;
    const seen = db.prepare('SELECT id FROM branches WHERE project = ? AND src = ?').get(project, `${SOURCE}:${source}`);
    if (seen) return store.getBranch(seen.id);
    const env = { actor: by, type: 'agent', ...TOOL };
    // Tied to a Final Cut project, the version plays as that project (as a part made from the
    // library read does); else as its shots when cut0 has every clip; else it has nothing to play
    // from cut0's own clips, and the length its file gives.
    const now = states.cutOf({ ...v, project, shots, fcp: tie });
    const tries = tie
      ? [...(tie.length && tie.length.toNumber() > 0 ? [[{ asset: tie.sequence, in: '0', out: tie.length.toString() }]] : []), [`cut0://asset/${tie.sequence}`]]
      : [...(now.ranges.length ? [now.ranges.map((r) => ({ asset: r.asset, in: r.in, out: r.out }))] : []), []];
    const after = triedFrom(project, v, root) ?? (v.after ? [...versions.values()].find((x) => x.project === project && x.branch && nameKey(x.part) === nameKey(v.part) && nameKey(x.version) === nameKey(v.after)) : null);
    let d;
    for (let i = 0; i < tries.length; i++) {
      const ranges = tries[i];
      try {
        d = store.branchDraft(env, project, {
          scene: scene.id ?? scene.name, label: safeText(title).slice(0, 300), rationale: safeText(v.line ?? NO_LINE),
          state: ranges.length ? 'done' : 'not built', ranges, ...(ranges.length || now.duration_s === null ? {} : { duration_s: now.duration_s }),
          ...(after ? { parent: after.branch } : {}), source: { system: SOURCE, id: source },
        }, { newPart: !scene.id, whole: v.list?.whole === true });
        break;
      } catch (e) {
        if (!(e instanceof Refusal) || i === tries.length - 1) throw e;
      }
    }
    const payload = { ...d.payload, ...(tie ? { sequence: tie.sequence, current: false } : {}) };
    const [ev] = store.appendEvents([{
      env: { ...env, project, ref: (n) => `b${n}`, class: d.class, about: d.about ?? undefined, derived: d.derived ?? [] },
      kind: 'branch', payload,
    }]);
    return store.getBranch(ev.ref);
  }

  // What a list said of a shot's own sound stays with it when a version file is read again that says nothing of it.
  const ownSoundKept = (was, s) => (was?.own_sound && s.own_sound === undefined && s.sound_in === undefined && s.sound_out === undefined && ['media', 'in', 'out'].every((k) => was[k] === s[k]) ? { own_sound: was.own_sound } : {});

  // One state of a version file, written to the log: the version (once) and this state of it.
  // Returns a plain reason when the version could not be placed as a record, else null. make: a part
  // may be made for it, when the film has none of the name.
  function record(sw, root, file, rel, id, v, hash, make = false) {
    const project = sw.project;
    const prev = versions.get(id);
    const shots = v.shots.map((s, i) => ({ ...s, ...ownSoundKept(prev?.shots[i], s), asset: s.media ? clipOf(project, s.media) : null }));
    const taken = prev?.branch ? madeOf(project, id, prev.branch) : null;
    const goes = !!taken || parts.leaves(project, prev, v.part);
    const stays = !!prev?.branch && !goes;
    let scene = stays ? { id: prev.scene, name: prev.scene_name } : v.list?.whole ? { id: FILM, name: 'The whole film' } : (goes ? taken ?? parts.wentTo(project, prev) : madeOf(project, id)) ?? parts.partOf(project, v.part);
    if (!scene.id) scene = parts.besideOf(project, v.part) ?? scene;
    const tie = tieOf(project, v);
    let branch = prev?.branch ?? null;
    let by = prev?.by ?? null;
    let problem = null;
    if (!stays && (scene.id || make)) {
      const writer = writerOf([file, ...(sw.given ? [path.join(sw.given, rel)] : [])]) ?? `${SOURCE}-${sw.first}`;
      try {
        const made = store.atomic(() => {
          const b = branchFor(project, id, v, shots, scene.id ? scene : { name: parts.freeName(project, calledIn(root, project, v.part)) }, tie, writer, goes ? `${id}:${prev.branch}` : id, root);
          if (goes) parts.replaced(project, prev, b.scene);
          return b;
        });
        [branch, by, scene] = [made.id, writer, { id: made.scene, name: store.sceneRow(project, made.scene).name }];
      } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        problem = `cut0 could not keep it as a version: ${e.problems.map((p) => p.fix).join(' ')}`;
      }
    }
    if (branch && branch === prev?.branch) scene = { id: prev.scene, name: prev.scene_name };
    const value = {
      id, folder: root, file: rel, hash, part: v.part, version: v.version, title: v.title, line: v.line, after: v.after, ...triedOf(v),
      branch, scene: branch ? scene.id : null, scene_name: branch ? scene.name : null, ...(branch ? {} : { unplaced: problem ?? scene.why }),
      by, fcp: tie ? { sequence: tie.sequence, name: tie.name } : prev?.fcp ?? null, fcp_named: v.fcp, preview_named: v.preview,
      ...(v.fps ? { fps: v.fps } : {}), ...(typeof v.preview_from_s === 'number' ? { preview_from_s: v.preview_from_s } : {}),
      ...Object.fromEntries(LISTS.filter((k) => v[k]).map((k) => [k, v[k]])), ...(v.edit_table ? { edit_table_named: v.edit_table } : {}),
      shots, left_out: v.left_out, ...(v.list ?? Object.fromEntries(['sent', 'rejected'].filter((k) => prev?.[k]).map((k) => [k, true]))),
    };
    // The same file placed, tied, matched and read as before says nothing new: no event.
    const read = (x) => JSON.stringify([x.shots, x.left_out ?? [], x.fps ?? null, x.preview_from_s ?? null, ...LISTS.map((k) => x[k] ?? null), x.edit_table_named ?? null, ...LIST_FIELDS.map((k) => x[k] ?? null), ...(x.from === 'list' ? [x.part, x.version, x.line ?? null] : [])]);
    const same = prev && ['hash', 'file', 'branch', 'unplaced', 'by'].every((k) => (prev[k] ?? null) === (value[k] ?? null))
      && (prev.fcp?.sequence ?? null) === (value.fcp?.sequence ?? null) && read(prev) === read(value);
    if (!same) revise(project, value);
    if (branch) { sayWhy(id); markBuilt(id); }
    return problem;
  }

  // The version a file holds, by the file it was last read from: one whose file was renamed keeps
  // its id, so a later file of the old name is another version and gets an id of its own.
  let byFile = { ver: -1, map: new Map() };
  function idOf(project, root, rel) {
    if (byFile.ver !== ver) byFile = { ver, map: new Map([...versions.values()].sort((a, b) => a.event - b.event).map((v) => [`${v.project}\0${v.folder}\0${v.file}`, v.id])) };
    const known = byFile.map.get(`${project}\0${root}\0${rel}`);
    if (known) return known;
    let id = versionId(root, rel);
    for (let n = 2; versions.has(id) && versions.get(id).file !== rel; n++) id = versionId(root, `${rel}\0${n}`);
    return id;
  }
  // A file that was renamed is the version it was: its own file is gone, and the new one says the
  // same thing to the letter, its part and its version with it. Anything less is another version.
  // here: every file found in this look, or null when not all of them were looked at.
  function renamed(project, root, v, hash, here) {
    if (!here) return null;
    return [...versions.values()].filter((x) => x.project === project && x.folder === root && x.hash === hash && x.part === v.part && x.version === v.version
      && !here.has(path.join(root, x.file))).sort((a, b) => b.event - a.event)[0]?.id ?? null;
  }

  // A file an agent worked with on the way to a version is none itself: "ending-v5-without-music.json" beside
  // "ending-v5.json", where nothing in it names another part. { to }: the part that version is of, as far as it is known; or null.
  function workOf(project, root, f, v, id) {
    const stem = stemOf(f.rel);
    const m = /^(.+?[-_ ](?:v|ver|version|take|draft|r)\d+[a-z]?)[-_ ].+$/i.exec(stem);
    if (!m || nameKey(`${v.part}${v.version}`) !== nameKey(stem)) return null;
    const of = [...versions.values()].find((x) => x.project === project && x.id !== id && x.branch && nameKey(`${x.part}${x.version}`) === nameKey(m[1]));
    if (of) return { to: of.scene };
    return plainFile(path.join(path.dirname(f.file), `${m[1]}.json`)) ? { to: parts.partOf(project, m[1].replace(/[-_ ][^-_ ]+$/, '')).id ?? null } : null;
  }

  // A version taken in from such a file once: no read lists it any more.
  const wasWork = (v) => state.files[path.join(v.folder, v.file)]?.work === true;

  // The versions of files that are read for the first time after this one, as they are told: [{ v, at }].
  const newOnes = (sw, root, waiting) => waiting.filter(({ f }) => !versions.has(idOf(sw.project, root, f.rel))).flatMap(({ f, st }) => {
    try { const v = readVersion(openRegularNoFollow(f.file, { maxBytes: MAX_FILE_BYTES, encoding: 'utf8' }), f.file)?.version; return v ? [{ v, at: st.mtime }] : []; } catch { return []; }
  });

  const KEY_IN_FILE = 'a key to cut0, or a link that opens the board as the owner, is in the file, so cut0 keeps nothing of it: take it out and save the file again';
  function readFile(sw, root, f, st, here, waiting = []) {
    let raw;
    try { raw = openRegularNoFollow(f.file, { maxBytes: MAX_FILE_BYTES, encoding: 'utf8' }); } catch { return; }
    const hash = sha(raw);
    const known = state.files[f.file];
    if (known?.hash === hash && known.r === READER) { state.files[f.file] = { ...known, ...st }; dirty = true; return; }
    const r = readVersion(raw, f.file);
    let id = idOf(sw.project, root, f.rel);
    if (r?.version && !versions.has(id)) id = renamed(sw.project, root, r.version, hash, here) ?? editLists.playedBy(sw.project, r.version, st.mtime, () => newOnes(sw, root, waiting)) ?? id;
    const work = r?.version ? workOf(sw.project, root, f, r.version, id) : null;
    // A file that held a version and holds none now is said, and its version stays as last read.
    if (work) {
      state.files[f.file] = { ...st, hash, r: READER, work: true };
      const was = versions.get(id);
      if (work.to && was?.branch && store.getBranch(was.branch)?.state !== 'superseded' && parts.free(sw.project, was)) parts.replaced(sw.project, was, work.to);
    } else if (!r) state.files[f.file] = { ...st, hash, r: READER, ...(versions.has(id) ? { id, problem: raw.trim() ? 'the file holds no version now: the version stays as it was last read' : 'the file is empty: the version stays as it was last read' } : {}) };
    else if (r.problem) state.files[f.file] = { ...st, hash, r: READER, id, problem: r.problem };
    else if (keyIn(JSON.stringify(r.version))) state.files[f.file] = { ...st, hash, r: READER, id, problem: KEY_IN_FILE };
    else {
      // A file that says what it said when it found no part waits on, whatever is read again.
      const said = versions.get(id)?.hash !== hash;
      const was = versions.get(id)?.from;
      const problem = record(sw, root, f.file, f.rel, id, r.version, hash, said && parts.may(sw.project, st.mtime));
      state.files[f.file] = { ...st, hash, r: READER, id, ...(problem ? { problem } : {}) };
      // The edit lists that stood for it as it was are held against it again.
      if (known || was === 'list') for (const file of editLists.listsOf(id)) state.files[file] = { ...state.files[file], r: 0 };
      // So are those of its name, and those of the same pictures.
      for (const file of [...editLists.namedAs(id), ...editLists.besideOf(id)]) if (state.files[file]) state.files[file] = { ...state.files[file], r: 0 };
      // One read before that an agent worked with on the way to this version is looked at once more.
      const own = `${f.file.slice(0, -path.extname(f.file).length)}`;
      for (const [file, x] of Object.entries(state.files)) if (x.id && !x.work && file !== f.file && file.startsWith(own) && /^[-_ ]/.test(file.slice(own.length)) && !file.slice(own.length).includes(path.sep)) state.files[file] = { ...x, r: 0 };
    }
    changed();
  }

  // The edit lists of a folder that were saved since they were read (edit-lists.mjs), the oldest first, but
  // once the folder was read the one being worked on before its copies. here: every file found, added to.
  function readLists(sw, root, found, here) {
    if (!found.lists.length) return;
    const unread = [];
    const film = filmKnown(sw.project);
    // Or what was written of the cut it was sent in, which may come after its lists.
    const notes = new Map(found.json.filter((x) => x.st && path.basename(x.rel) === SENT_NOTE).map((x) => [path.dirname(x.file), x.st.mtime]));
    const filmOf = (file) => { const at = notes.get(path.dirname(file)); return at ? `${film}:${at}` : film; };
    for (const f of found.lists) {
      const { st } = f;
      if (!st || st.size > MAX_FILE_BYTES) continue;
      here.add(f.file);
      const known = state.files[f.file];
      if ((!known && found.partial) || (known && known.r === LIST_READER && known.size === st.size && known.mtime === st.mtime && !(known.unsure && known.film !== filmOf(f.file)))) continue;
      if (now() - st.mtime < settleMs) continue;
      unread.push(f);
    }
    if (!unread.length) return;
    const first = !Object.keys(state.files).some((file) => LIST_EXT.has(path.extname(file).toLowerCase()) && file.startsWith(root + path.sep));
    editLists.begin();
    const ctx = editLists.around(sw.project, root, found.lists.map((f) => f.rel), theirsIn(root, sw.project));
    const made = new Map();
    for (const f of unread) { const d = path.dirname(f.file); made.set(d, Math.max(made.get(d) ?? 0, f.st.mtime)); }
    const order = new Map(unread.map((f) => {
      const n = ctx.nameOf(f.rel);
      return [f, { turn: !n.version && !first ? 0 : 1, at: !n.version && first ? Infinity : ctx.whole.has(n.dir) ? made.get(path.dirname(f.file)) : f.st.mtime, dir: n.dir, tried: n.tried ? 1 : 0, part: n.part }];
    }));
    unread.sort((a, b) => {
      const [x, y] = [order.get(a), order.get(b)];
      return x.turn - y.turn || (x.at === y.at ? 0 : x.at - y.at) || (x.dir < y.dir ? -1 : x.dir > y.dir ? 1 : 0) || x.tried - y.tried || inPlay(x.part, y.part) || a.st.mtime - b.st.mtime || (a.file < b.file ? -1 : 1);
    });
    for (const f of unread) ctx.waiting.set(f.file, f);
    for (const f of unread) { ctx.waiting.delete(f.file); readList(sw, root, f, ctx, first, filmOf(f.file)); }
    editLists.keepFilms(sw, root);
  }
  // What a list cut0 was not sure of is read again for: the film has other clips or parts.
  const filmKnown = (project) => `${db.prepare('SELECT count(*) AS n FROM asset_paths WHERE project = ?').get(project).n}:${parts.names(project).length}`;
  function readList(sw, root, f, ctx, first = false, film = filmKnown(sw.project)) {
    let raw;
    try { raw = openRegularNoFollow(f.file, { maxBytes: MAX_FILE_BYTES, encoding: 'utf8' }); } catch { return; }
    const hash = sha(raw);
    const known = state.files[f.file];
    if (known?.hash !== hash) songs?.named(sw.project, root, filmIn(root, sw.project), raw);
    if (known?.hash === hash && known.r === LIST_READER && !known.unsure && !known.no) { state.files[f.file] = { ...known, ...f.st }; dirty = true; return; }
    // A list of what the person liked or turned down is no edit, and is kept for their own page (marks.mjs).
    const marks = known?.id || ctx.named.has(f.file) ? null : readMoments(raw, stemOf(f.rel), { named: ctx.nameOf(f.rel).named, clip: editLists.clipIn(sw.project) });
    if (marks && !keyIn(JSON.stringify(marks.rows))) {
      state.files[f.file] = { ...f.st, hash, r: LIST_READER, no: true, moments: momentLists.keep(sw.project, root, f.rel, marks.rows, f.st.mtime) };
      changed();
      return;
    }
    const got = editLists.take(sw, root, f, f.st, raw, hash, { ctx, first, versionId, keyIn });
    const { key, ...entry } = got;
    if (entry.unsure && known?.unsure === entry.unsure && known.hash === hash) { state.files[f.file] = { ...known, ...f.st, film }; dirty = true; return; }
    state.files[f.file] = { ...entry, r: LIST_READER, ...(entry.unsure ? { film, since: known?.unsure ? known.since ?? f.st.mtime : f.st.mtime, ...(first && now() - f.st.mtime > DAY_MS ? { before: true } : {}) } : {}), ...(key ? { problem: KEY_IN_FILE } : {}) };
    changed();
  }

  // ---------- one folder ----------

  function scan(root, sw, all = false) {
    let top = null;
    try { top = fs.lstatSync(root); } catch { /* gone */ }
    if (!top?.isDirectory() || !stillAt(root)) {
      if (folderProblems.get(root) !== 'gone') { folderProblems.set(root, 'gone'); ver++; }
      return;
    }
    ignores.set(root, ignoredIn(root, sw.project));
    if (!looks.has(root)) looks.set(root, createLook({ maxDepth, maxEntries, now, ignore: (rel) => ignores.get(root)(rel) }));
    const found = looks.get(root)(root, { all });
    const dirs = found.json.filter((f) => path.basename(f.rel) === 'cut0.project.json' && path.dirname(f.rel) !== '.').sort((a, b) => (b.st?.mtime ?? 0) - (a.st?.mtime ?? 0)).map((f) => path.dirname(f.rel));
    filmDirs.set(root, found.partial ? [...new Set([...dirs, ...(filmDirs.get(root) ?? [])])] : dirs);
    const { at: made, fmt } = formatIn(root, sw.project);
    songs?.look(root, sw.project, { at: made, fmt });
    const making = begunIn(path.join(made, fmt.parts_dir ?? 'film/v1'), now()).map((x) => [x.part, x.name]).join('\n');
    if ((begun.get(root) ?? '') !== making) { begun.set(root, making); ver++; }
    const problem = found.truncated ? 'truncated' : null;
    if ((folderProblems.get(root) ?? null) !== problem) { if (problem) folderProblems.set(root, problem); else folderProblems.delete(root); ver++; }
    const here = new Set();
    const unread = [];
    for (const f of found.json) {
      const { st } = f;
      if (!st || st.size > MAX_FILE_BYTES) continue;
      here.add(f.file);
      const known = state.files[f.file];
      // Until every folder was listed, a new file waits: they are read in the order they were saved.
      if (!known && found.partial) continue;
      if (known && known.r === READER && known.size === st.size && known.mtime === st.mtime) continue;
      // A file saved this instant may still be half written: it is read on the next look.
      if (now() - st.mtime < settleMs) continue;
      unread.push({ f, st });
    }
    // Files found in one look are read oldest first: the version read just before another is then
    // the one saved before it.
    unread.sort((a, b) => a.st.mtime - b.st.mtime || (a.f.file < b.f.file ? -1 : a.f.file > b.f.file ? 1 : 0));
    const every = found.truncated || found.partial ? null : new Set(found.json.map((f) => f.file));
    for (const [i, { f, st }] of unread.entries()) readFile(sw, root, f, st, every, unread.slice(i + 1));
    readLists(sw, root, found, here);
    // A file that is gone leaves its version as it last was; only what was said about the file goes.
    if (!found.partial) for (const file of Object.keys(state.files)) {
      if (!here.has(file) && file.startsWith(root + path.sep)) { delete state.files[file]; changed(); }
    }
    listed = { root, project: sw.project, parts: readFilmManifest(made, fmt)?.parts ?? [] };
    try { for (const v of versions.values()) if (v.folder === root && v.project === sw.project) { watchPreview(root, v, found.movies); watchNamed(root, v); } } finally { listed = null; }
  }

  // The other files a version names: its edit table and its rendered pieces. Looked for on each
  // look, like its movie: inside the followed folder, through no link. The table is read when it
  // changed; a piece is only found or not.
  function watchNamed(root, v) {
    const json = path.join(root, v.file);
    if (v.edit_table_named) {
      const file = namedPreview(root, json, v.edit_table_named, TABLE_EXT);
      const st = file ? plainFile(file) : null;
      const t = tables.get(v.id);
      if (!st) {
        if (!t?.gone) { tables.set(v.id, { gone: true }); ver++; }
      } else if (!(t && t.file === file && t.size === st.size && t.mtime === st.mtime) && now() - st.mtime >= settleMs) {
        let entry = { file, ...st };
        if (st.size > MAX_TABLE_BYTES) entry.unread = `it is larger than the ${MAX_TABLE_BYTES} bytes one edit table may hold`;
        else {
          try { entry.parsed = checks.readTable(openRegularNoFollow(file, { maxBytes: MAX_TABLE_BYTES, encoding: 'utf8' })); } catch { entry = { ...entry, unread: 'it could not be opened' }; }
        }
        tables.set(v.id, entry);
        ver++;
      }
    } else if (tables.delete(v.id)) ver++;
    if (v.pieces?.length) {
      const found = v.pieces.map((p) => namedPreview(root, json, p.file));
      const key = found.map((x) => x ?? '').join('\0');
      if (pieceFiles.get(v.id)?.key !== key) { pieceFiles.set(v.id, { key, found }); ver++; }
    } else if (pieceFiles.delete(v.id)) ver++;
  }

  // A version whose part did not exist, whose part went as the film was put together anew, that an agent
  // put into another part, or whose Final Cut project was not read yet, is looked at again when the log has
  // moved: placed, or tied, by a new state of the version. One that was replaced comes back only with a new
  // state of its file.
  let pendingHead = null;
  const looked = new Set(); // versions whose file was held against the reason their record gives
  function placePending() {
    const head = store.head().hash;
    if (head === pendingHead) return;
    const gone = new Map();
    const goneIn = (project) => gone.get(project) ?? gone.set(project, new Set(store.sceneRows(project).filter((r) => r.status !== 'live').map((r) => r.id))).get(project);
    const took = new Set(db.prepare('SELECT src FROM branches WHERE src GLOB ?').all(`${SOURCE}:*:b*`).map((r) => r.src));
    for (const v of [...versions.values()]) {
      const sw = switches.folders.get(v.folder);
      if (!sw?.on || sw.project !== v.project) continue;
      if (v.branch && !looked.has(v.id)) { looked.add(v.id); sayWhy(v.id); }
      const lost = !!v.branch && (took.has(srcOf(v.id, v.branch)) || (goneIn(v.project).has(v.scene) && store.getBranch(v.branch)?.state !== 'superseded' && parts.leaves(v.project, v, v.part)) || (parts.strayed(v.project, v) && parts.free(v.project, v)));
      if (v.branch && v.fcp && !lost) continue;
      place(sw, v, lost);
    }
    pendingHead = store.head().hash;
  }
  // One version again, as its file was last read. make: where it finds no part, one is made for it.
  function place(sw, v, make = false) {
    const file = path.join(v.folder, v.file);
    if (v.from === 'list' ? !editLists.held(v.id) : state.files[file]?.hash !== v.hash) return;
    const shape = { part: v.part, version: v.version, title: v.title, line: v.line, after: v.after, ...triedOf(v), fcp: v.fcp_named, preview: v.preview_named, fps: v.fps ?? null, preview_from_s: v.preview_from_s ?? null, ...Object.fromEntries(LISTS.filter((k) => v[k]).map((k) => [k, v[k]])), ...(v.edit_table_named ? { edit_table: v.edit_table_named } : {}), shots: v.shots.map(({ asset: _a, ...s }) => s), left_out: v.left_out, ...(v.from === 'list' ? { list: Object.fromEntries(LIST_FIELDS.filter((k) => v[k] !== undefined).map((k) => [k, v[k]])) } : {}) };
    const placed = make || (!v.branch && (madeOf(v.project, v.id) ?? parts.partOf(v.project, v.part)).id);
    const tied = !v.fcp && tieOf(v.project, shape);
    if (!placed && !tied) return;
    const problem = record(sw, v.folder, file, v.file, v.id, shape, v.hash, make);
    if (!state.files[file] || (state.files[file].problem ?? null) === problem) return;
    state.files[file] = { ...state.files[file], ...(problem ? { problem } : { problem: undefined }) };
    changed();
  }

  // ---------- the movie beside the file ----------

  // The movie of a version: the one the file names, else the one named <file's name>-preview
  // anywhere under the folder (an MP4 before another kind, then the newest). Every film saved as edit lists
  // has a list of the same name, so one of those is named for its version, or lies beside a list of it.
  // The movie the film's list of parts names for a part (FILM.tsv) is of the list the part is cut from now, and of no
  // earlier version of it: where cut0 knows which version that list stands for, it is that one's alone, and not before
  // it was made again after the list was saved.
  let listed = null; // while a folder is gone through: its list of parts, read once
  // A part as the film's own list calls it ("The lake"), where the file of its shots has only what a file name can hold (THE_LAKE.tsv).
  const calledIn = (root, project, part) => { const name = partNamed(listedNow(root, project), part)?.name; return name && sceneKey(name) === sceneKey(part) ? name : part; };
  const listedNow = (root, project) => (listed?.root === root && listed.project === project ? listed.parts : partsListed(root, project));
  const partsListed = (root, project) => { const { at, fmt } = formatIn(root, project); return readFilmManifest(at, fmt)?.parts ?? []; };
  function nowMovie(root, v) {
    const parts = listedNow(root, v.project);
    // By its list where that is known: a list may call its part otherwise than the film does.
    const p = parts.find((x) => x.table_file && state.files[x.table_file]?.id === v.id) ?? partNamed(parts, v.part);
    if (!p?.preview_file) return null;
    const list = p.table_file ? state.files[p.table_file] : null;
    if (!list?.id) return p.preview_file;
    return list.id === v.id && (plainFile(p.preview_file)?.mtime ?? 0) >= list.mtime ? p.preview_file : null;
  }
  function movieOf(root, v, movies) {
    const named = namedPreview(root, path.join(root, v.file), v.preview_named);
    if (named) return named;
    const fromManifest = nowMovie(root, v);
    if (fromManifest) return fromManifest;
    const list = (v.from === 'list' ? editLists.moviesOf(v, root, movies) : movies.get(stemOf(v.file).toLowerCase()) ?? [])
      .map((m) => ({ ...m, st: plainFile(m.file) })).filter((m) => m.st)
      .sort((a, b) => (a.ext === '.mp4' ? 0 : 1) - (b.ext === '.mp4' ? 0 : 1) || b.st.mtime - a.st.mtime);
    return list[0]?.file ?? null;
  }
  function watchPreview(root, v, movies) {
    const file = movieOf(root, v, movies);
    const p = state.previews[v.id];
    if (!file) {
      // One that had the movie of its part's list, and is not what that list says now: it keeps it while the movie is
      // still as it was then, and has none once the next version's is there.
      if (p && !jobs.has(v.id) && listedNow(root, v.project).some((x) => x.preview_file === p.file)) {
        const is = plainFile(p.file);
        if (!p.its || (!p.made && (is?.size !== p.size || is.mtime !== p.mtime))) { delete state.previews[v.id]; changed(); }
      }
      return;
    }
    const its = file === nowMovie(root, v);
    if (its && p?.file === file && p.status === 'ready' && !p.its) { p.its = true; changed(); }
    const st = plainFile(file);
    if (!st) return;
    // A movie left as being looked at with no job behind it (cut0 stopped first) is looked at again.
    const left = p?.status === 'pending' && !jobs.has(v.id);
    if (p && !left && p.file === file && p.size === st.size && p.mtime === st.mtime) {
      // A movie that plays and was not checked yet (cut0 stopped first, or it was made ready by
      // an older cut0) is checked now.
      if (p.status === 'ready' && MOVIE_STEPS.some(([, due]) => due(v, p))) queueChecks(v.id);
      return;
    }
    if (now() - st.mtime < settleMs) return;
    if (jobs.has(v.id)) return;
    state.previews[v.id] = { file, root, ...st, status: 'pending' };
    changed();
    jobs.set(v.id, prepare(v, file, root, st).then(() => { if (its && state.previews[v.id]) state.previews[v.id].its = true; queueChecks(v.id); }, (e) => {
      state.previews[v.id] = { file, root, ...st, status: 'failed', error: plainly(e) ?? String(e?.problems?.[0]?.fix ?? e?.message ?? e).split('\n')[0].slice(0, 300) };
      changed();
    }).finally(() => { jobs.delete(v.id); sweep(); markBuilt(v.id); if (!stopping) { try { save(); } catch { /* next look */ } tell(); } }));
  }

  // What is done with a version's movie once it plays: each step by the name its result is kept
  // under on the movie's entry in the state, what says whether it is due (null when it is not;
  // else a mark, kept with the result unless it is 'once'), and the step. One movie at a time,
  // the steps in this order, in the background. A step returns its result, or null when it was
  // stopped before it ended. A result is never done again while its mark stands: a step that
  // failed, or found a movie gone, says so once and is not tried in a loop.
  const MOVIE_STEPS = [
    ['checks', (v, p) => (p.checks ? null : 'once'), (v, p, signal) => checks.movie(v.project, { file: p.file, branch: v.branch ?? null, sound: p.sound ?? null }, signal)],
    ['compare', (v, p) => { const c = compareFor(v); return c?.ask && p.compare?.mark !== c.mark ? c.mark : null; }, (v, p, signal) => runCompare(store, v.project, compareFor(v), signal)],
  ];
  let checking = Promise.resolve();
  const movieMark = (p) => `${p.file}\0${p.size}\0${p.mtime}`;
  function queueChecks(id) {
    const key = `checks:${id}`;
    if (jobs.has(key) || stopping) return;
    const job = checking.then(() => runChecks(id)).catch((e) => log(`work folders: ${String(e?.stack ?? e).slice(0, 400)}`));
    checking = job;
    jobs.set(key, job.finally(() => { jobs.delete(key); if (!stopping) { try { save(); } catch { /* next look */ } tell(); } }));
  }
  async function runChecks(id) {
    for (const [name, due, step] of MOVIE_STEPS) {
      const v = versions.get(id);
      const p = state.previews[id];
      const want = !stopping && v && p?.status === 'ready' ? due(v, p) : null;
      if (!want) continue;
      const mark = movieMark(p);
      const began = now();
      let result;
      try { result = await heavy.run({ kind: 'the checks of a movie', signal: stopper.signal }, () => step(v, p, AbortSignal.any([stopper.signal, jobSignalNow()].filter(Boolean)))); } catch (e) {
        result = { status: 'failed', error: plainly(e) ?? String(e?.problems?.[0]?.fix ?? e?.message ?? e).split('\n')[0].slice(0, 300) };
      }
      // Stopped, or the movie was saved again meanwhile: nothing is kept, and it is done again.
      const cur = state.previews[id];
      if (!result || stopping || stopper.signal.aborted || !cur || movieMark(cur) !== mark) continue;
      state.previews[id] = { ...cur, [name]: { ...result, ...(want === 'once' ? {} : { mark: want }), at: new Date(began).toISOString() } };
      changed();
    }
  }
  // What plays: the movie as it is when a browser plays it, else a copy made on this Mac.
  // The copy is named by the movie, not by the version: versions that play one movie wait for one copy of it.
  function toPlay(file, st) {
    const tag = `wf${sha(file).slice(0, 12)}-${st.size.toString(16)}-${st.mtime.toString(16)}`;
    if (!making.has(tag)) making.set(tag, (async () => {
      const info = await inspect(file, 'preview', { id: tag });
      if (info.type !== 'video') throw new Error('the preview is not a movie');
      if (info.reasons.every((r) => PLAYS_AS_IT_IS.has(r))) return { info, made: null };
      const m = { ...info, path: file };
      const make = () => (remuxable(m) ? makeRemux : makeProxy)(m, { proxyDir: playDir, log });
      return { info, made: (await heavy.run({ kind: 'a movie to play', first: true, signal: stopper.signal }, () => withQos('nice', make))).out };
    })().finally(() => making.delete(tag)));
    return making.get(tag);
  }
  async function prepare(v, file, root, st) {
    const same = Object.values(state.previews).find((p) => p?.made && p.status === 'ready' && p.file === file && p.size === st.size && p.mtime === st.mtime && fs.existsSync(p.made));
    const { info, made } = same
      ? { made: same.made, info: { reasons: same.why_made, duration: same.duration_s, fps: same.fps, width: same.width, height: same.height, audio: same.sound } }
      : await toPlay(file, st);
    state.previews[v.id] = {
      file, root, ...st, status: 'ready', as_is: !made, ...(made ? { made, why_made: info.reasons } : {}),
      duration_s: info.duration ?? null, fps: info.fps ?? null, width: info.width ?? null, height: info.height ?? null, sound: Boolean(info.audio),
    };
    changed();
  }
  // A version cut0 cannot build from its own clips is done once its movie plays. One it could build
  // when it was first read, and cannot since its file was saved again, is not built until then; what
  // anybody said of its state since stands.
  const stateSaid = (branch) => !!db.prepare("SELECT 1 FROM events WHERE kind = 'version_state' AND id > ? AND json_extract(payload, '$.branch') = ? AND json_extract(payload, '$.state') IS NOT NULL LIMIT 1").get(Number(branch.slice(1)), branch);
  function markBuilt(id) {
    const v = versions.get(id);
    if (!v?.branch) return;
    const p = state.previews[id]?.status ?? null;
    try {
      const b = store.getBranch(v.branch);
      const is = b?.state === 'not built' && p === 'ready' ? 'done'
        : b?.state === 'done' && !b.ranges.length && !['ready', 'pending'].includes(p) && !stateSaid(b.id) ? 'not built' : null;
      if (is) store.setVersionState({ actor: b.author, type: 'agent', ...TOOL }, v.project, { branch: b.id, state: is });
    } catch (e) { if (!(e instanceof Refusal)) log(`work folders: version state not set: ${String(e?.message ?? e).slice(0, 200)}`); }
  }

  // What is wrong with the reason a version's file gives, in words, where it gives one that is none; else null.
  function emptyLine(v) {
    const { before } = v.line ? linkOf(v) : {};
    return v.line ? noReason(v.line, { names: [v.version, v.part], before: before?.branch ? { name: before.branch, reason: before.line } : null }) : null;
  }
  // A version whose file said why it is there only after it was first read: its record says so from then.
  function sayWhy(id) {
    const v = versions.get(id);
    const b = v?.branch && v.line ? store.getBranch(v.branch) : null;
    if (!b || emptyLine(v) || !noReason(reasonOf(b), { names: [v.version, v.part] })) return;
    try { store.setVersionState({ actor: b.author, type: 'agent', ...TOOL }, v.project, { branch: b.id, why: safeText(v.line) }); } catch (e) { if (!(e instanceof Refusal)) log(`work folders: version reason not set: ${String(e?.message ?? e).slice(0, 200)}`); }
  }

  const byPreview = (pid) => [...versions.values()].find((v) => previewId(v.id) === pid) ?? null;
  // What the owner's board plays for a version: null when it has no movie.
  function playOf(v) {
    const p = state.previews[v.id];
    if (!p) return null;
    const id = previewId(v.id);
    if (p.status === 'ready') {
      return {
        id, status: 'ready', as_is: p.as_is === true, ...(previews ? { url: previews.signedUrl(id) } : {}),
        duration_s: p.duration_s ?? null, ...(p.as_is ? {} : { line: `Made into a movie a browser plays, on this Mac (${(p.why_made ?? []).join(', ')}).` }),
      };
    }
    if (p.status === 'failed') return { id, status: 'failed', line: `The movie beside the file cannot be played: ${p.error}` };
    return { id, status: 'pending', line: 'The movie beside the file is being checked.' };
  }
  // GET /media/preview/<id> for a followed movie, once previews.mjs has checked access: a function
  // that serves it, or null when the id is not one of these.
  function serverOf(pid) {
    const v = byPreview(pid);
    const p = v ? state.previews[v.id] : null;
    if (!p || p.status !== 'ready') return null;
    return (req, res, { pathOf } = {}) => (p.made
      ? serveFile(req, res, p.made, 'video/mp4', { roots: [playDir], pathOf })
      : serveFile(req, res, p.file, 'video/mp4', { roots: [p.root], pathOf }));
  }
  // The same movie for its first picture (preview-stills.mjs).
  function movieFileOf(pid) {
    const v = byPreview(pid);
    const p = v ? state.previews[v.id] : null;
    if (!p || p.status === 'failed') return null;
    if (p.status !== 'ready') return { waiting: 'The movie beside the file is being checked.' };
    return p.made ? { file: p.made, roots: [playDir] } : { file: p.file, roots: [p.root] };
  }
  if (previews?.asIs) previews.asIs(serverOf, movieFileOf);

  // ---------- one look ----------

  // A folder counts as on, or off, from the moment the owner says so.
  function readSwitchesNow() {
    const before = switches.last;
    readSwitches(db, switches);
    if (switches.last !== before) ver++;
  }
  // all: everything is looked at, not only what was written lately and what is in its turn.
  function tick(all = false) {
    if (busy || stopping) return;
    busy = true;
    try {
      readSwitchesNow();
      sync();
      if (!ready()) return;
      for (const [root, sw] of switches.folders) {
        if (!sw.on || !sw.project) continue;
        try { scan(root, sw, all); } catch (e) {
          if (e instanceof Refusal) log(`work folders: ${e.problems.map((p) => p.fix).join(' ')}`);
          else log(`work folders: ${String(e?.stack ?? e).slice(0, 400)}`);
        }
      }
      placePending();
      save();
    } finally { busy = false; tell(); }
  }

  // What the owner has switched since the last look. The board asks right after he switches one, before the
  // next look: it is told of it then.
  function switched() {
    const before = switches.last;
    readSwitches(db, switches);
    if (switches.last !== before) ver++;
  }

  // ---------- reads, for the owner's board ----------

  const shownTo = (v) => !v.branch || shownIn(store, v.project).branch(v.branch);
  // Shots marked missing: a piece cut0 does not have, or a shot the file does not say enough about.
  const missingOf = (v) => matched(v).filter((s) => !s.asset || s.unusable).length;
  const unusableOf = (v) => v.shots.filter((s) => s.unusable).length;
  // Why cut0 plays a version from its movie only, as its file is now, when it has every clip.
  const refusedOf = (v) => (v.branch && !v.fcp ? states.refusedOf(v) : null);
  const placeFor = (v) => placeOf(v.project, v.shots, v.fps ?? null, v.fcp?.sequence ?? null);
  // For the board read: where the version starts inside its part and how long it is, when its rec
  // frames place it, and what there is to say about them.
  function recOut(v) {
    const place = placeFor(v);
    return {
      ...(place.placed ? { start_s: round6(place.first / place.fps), length_s: round6((place.last - place.first) / place.fps), fps: round6(place.fps), fps_from: place.from } : {}),
      ...(place.line ? { rec_line: place.line } : {}),
    };
  }
  // ---------- the version before, what changed since it, and the reasons that carry ----------

  // All of this is worked out when it is read, from the newest state of every version, and never
  // written: a file that arrives late, or is read again, changes what another version carries
  // only through the chain of versions the files themselves name.
  let derived = { key: null, parts: null, links: new Map(), outs: new Map(), tables: new Map(), lists: new Map(), compares: new Map(), heard: new Map() };
  function derivedNow() {
    const key = `${store.head().hash}\0${ver}`;
    if (derived.key !== key) derived = { key, parts: null, links: new Map(), outs: new Map(), tables: new Map(), lists: new Map(), compares: new Map(), heard: new Map() };
    return derived;
  }
  const nameOf = (v) => `${v.part} ${v.version}`;
  // The other versions of a version's part: of the same project, with the part named alike
  // (case, spaces and dashes aside) or placed in the same part of the film.
  function peersOf(v) {
    const d = derivedNow();
    if (!d.parts) {
      d.parts = new Map();
      const add = (k, x) => { const list = d.parts.get(k); if (list) list.push(x); else d.parts.set(k, [x]); };
      for (const x of versions.values()) {
        add(`${x.project}\0name:${nameKey(x.part)}`, x);
        if (x.scene) add(`${x.project}\0part:${x.scene}`, x);
      }
    }
    const named = d.parts.get(`${v.project}\0name:${nameKey(v.part)}`) ?? [];
    const placed = v.scene ? d.parts.get(`${v.project}\0part:${v.scene}`) ?? [] : [];
    return [...new Set([...named, ...placed])].filter((x) => x.id !== v.id);
  }
  // The version a file names in "after": of its own part, by name. With more than one of that
  // name, the one in the same folder, else the one read first.
  function namedBy(v) {
    const from = triedFrom(v.project, v);
    if (from?.id && from.id !== v.id) return from;
    if (!v.after) return null;
    const k = nameKey(v.after);
    return peersOf(v).filter((x) => nameKey(x.version) === k)
      .sort((a, b) => (a.folder === v.folder ? 0 : 1) - (b.folder === v.folder ? 0 : 1) || a.born - b.born)[0] ?? null;
  }
  // The version before: the one the file names in "after"; else the version of the same part
  // read just before it, unless that one says it follows this one. A file that names a version
  // cut0 has not found is compared with nothing: it is never compared with another one instead.
  function beforeOf(v) {
    if (v.from === 'list') return listBefore(v);
    if (v.after || namedBy(v)) {
      const b = namedBy(v);
      return b ? { before: b, by: 'after', line: null }
        : { before: null, by: null, line: `the file says it follows "${v.after}", and no followed version of this part has that name, so it is compared with nothing and no reason is carried` };
    }
    const follows = (c) => {
      const seen = new Set([c.id]);
      for (let cur = namedBy(c); cur && !seen.has(cur.id); cur = namedBy(cur)) {
        if (cur.id === v.id) return true;
        seen.add(cur.id);
      }
      return false;
    };
    const b = peersOf(v).filter((x) => x.born < v.born).sort((x, y) => y.born - x.born).find((x) => !follows(x)) ?? null;
    return { before: b, by: b ? 'order' : null, line: null };
  }
  // Of a version made of an edit list: what it was tried on; else the one of its part saved last before it,
  // a try or one only worked on aside. The one being worked on follows the newest of them.
  const { savedIn: savedOf, filmsOf } = states;
  function listBefore(v) {
    const others = peersOf(v).filter((x) => !x.tried && !x.working);
    const on = v.tried ? namedBy(v) : null;
    const at = v.working ? Infinity : savedOf(v);
    const b = on ?? others.filter((x) => savedOf(x) < at || (savedOf(x) === at && x.born < v.born)).sort((x, y) => savedOf(y) - savedOf(x) || y.born - x.born)[0] ?? null;
    return { before: b, by: b ? (on ? 'after' : 'order') : null, line: null };
  }
  // One frame of a version, in seconds: from the file's fps, else the project's own Final Cut
  // rate, else its movie's. 0 when none is known: ranges are then the same only when equal.
  const rateOfVersion = (v) => {
    const r = rateFor(v.project, v.fps ?? null, v.fcp?.sequence ?? null);
    if (r) return r;
    const fps = state.previews[v.id]?.fps ?? null;
    return typeof fps === 'number' && fps > 0 ? { fps, from: 'movie' } : null;
  };
  const frameOf = (v) => { const r = rateOfVersion(v); return r ? 1 / r.fps : 0; };
  // A version beside the one before: { before, by, line, now, was, to, changes }.
  function linkOf(v) {
    const d = derivedNow();
    let link = d.links.get(v.id);
    if (!link) {
      const { before, by, line } = beforeOf(v);
      const now = matched(v);
      if (!before) link = { before: null, by, line, now };
      else {
        const was = matched(before);
        const to = matchShots(now, was);
        link = { before, by, line, now, was, to, changes: changesOf(now, was, to, frameOf(v)) };
      }
      d.links.set(v.id, link);
    }
    return link;
  }
  // The edit table a version names, checked: { out, problem }, or null when it names none. Worked
  // out from the table as last read and the project as it is now, at the frame rate the version
  // file itself gives: never the project's, never the movie's.
  function tableFor(v) {
    if (!v.edit_table_named) return null;
    const d = derivedNow();
    if (!d.tables.has(v.id)) {
      d.tables.set(v.id, checks.table(v.project, tables.get(v.id) ?? null, { named: v.edit_table_named, name: nameOf(v), part: v.part, rate: v.fps ?? null, clipOf }));
    }
    return d.tables.get(v.id);
  }
  // Which titles and rendered pieces appeared, went or moved since the version before: each null
  // unless both files give that list (a file that leaves a list out says nothing about it).
  function listsFor(v) {
    const d = derivedNow();
    if (!d.lists.has(v.id)) {
      const b = linkOf(v).before;
      const frame = frameOf(v);
      d.lists.set(v.id, {
        titles: v.titles && b?.titles ? listChanges(v.titles, b.titles, titleKey, frame) : null,
        pieces: v.pieces && b?.pieces ? listChanges(v.pieces, b.pieces, pieceKey, frame) : null,
      });
    }
    return d.lists.get(v.id);
  }
  // ---------- the movie beside the movie of the version before ----------

  // Each shot's seconds in the version's own movie, [from, to]: its rec frames at the version's
  // frame rate, less where the movie begins. Null when rec does not place the shots.
  function clockOf(v) {
    const place = placeFor(v);
    if (!place.placed) return null;
    const from = v.preview_from_s ?? 0;
    return { fps: place.fps, at: v.shots.map((s) => [s.rec[0] / place.fps - from, s.rec[1] / place.fps - from]) };
  }
  // What there is to compare for a version, worked out from both versions and both movies as
  // they are now: null with no version before; { status, line } when the two movies cannot be
  // compared or are not both looked at yet; else what the comparison is asked, with a mark that
  // changes with either movie and with anything asked.
  function compareOf(v) {
    const link = linkOf(v);
    const b = link.before;
    if (!b) return null;
    const names = { now: nameOf(v), before: nameOf(b) };
    const p = state.previews[v.id];
    const q = state.previews[b.id];
    const not = (line) => ({ status: 'not compared', line, before: b, names });
    if (!p) return not(`${names.now} has no movie, so nothing is compared with ${names.before}`);
    if (p.status === 'failed') return not(`the movie of ${names.now} cannot be played, so it is not compared with ${names.before}`);
    if (!q) return not(`${names.before}, the version before, has no movie, so the movie of ${names.now} is compared with nothing`);
    if (q.status === 'failed') return not(`the movie of ${names.before}, the version before, cannot be played, so the movie of ${names.now} is compared with nothing`);
    if (p.status !== 'ready' || q.status !== 'ready') return { status: 'pending', line: 'Both movies are being looked at first.', before: b, names };
    // One file is made over and over for a part: what it holds now is one of the two.
    if (p.file === q.file && !q.made) return not(`the movie of ${names.before}, the version before, was made over by the one of ${names.now}, so the two are not compared`);
    const nowAt = clockOf(v);
    const wasAt = clockOf(b);
    if (!nowAt || !wasAt) {
      const which = [...(nowAt ? [] : [names.now]), ...(wasAt ? [] : [names.before])];
      return not(`the shots of ${which.join(' and ')} are not placed in ${which.length === 1 ? 'its' : 'their'} movie (that takes rec on every shot and a frame rate), so the two movies are not compared`);
    }
    const ask = askOf({
      version: v.branch ?? v.id, before: b.branch ?? b.id, now: link.now, was: link.was, changes: link.changes,
      nowAt: nowAt.at, wasAt: wasAt.at, frame: 1 / Math.min(nowAt.fps, wasAt.fps),
      oldLength: q.duration_s ?? Infinity, newLength: p.duration_s ?? Infinity, lists: v, listsBefore: b,
    });
    // With nothing to lay over anything the comparison would fall back to the two movies on one
    // clock, which says nothing about what the files say: it is not asked.
    if (!ask.pairs.length && !ask.pieces.old.length && !ask.pieces.new.length) return not(`no shot of ${names.now} lies inside its movie, so the two movies are not compared`);
    return { ask, oldMovie: q.file, newMovie: p.file, names, before: b, mark: sha(JSON.stringify([movieMark(q), movieMark(p), ask])).slice(0, 16) };
  }
  function compareFor(v) {
    const d = derivedNow();
    if (!d.compares.has(v.id)) d.compares.set(v.id, compareOf(v));
    return d.compares.get(v.id);
  }
  // Whether the two lists say themselves that the version is heard another way: louder, quieter, another song or place in it.
  function soundDiffers(v, before) {
    const { heard } = derivedNow();
    const mix = (x) => { try { return mixOf(parseEditTableTsv(fs.readFileSync(listOf(x), 'utf8')).rows, placeFor(x).fps ?? 24); } catch { return null; } };
    if (!heard.has(v.id)) { const { look: _l, ...m } = mixAgainst(mix(v), mix(before)); heard.set(v.id, Object.values(m).some(Boolean)); }
    return heard.get(v.id);
  }
  // Where a version's comparison stands: { c, r }, r the answer kept for what is asked now, or
  // what says why there is none. Null with no version before. An answer kept for another state
  // of the movies or the files is not shown: it is being made again.
  function compareNow(v) {
    const c = compareFor(v);
    if (!c) return null;
    if (!c.ask) return { c, r: { status: c.status, line: c.line } };
    const r = state.previews[v.id]?.compare;
    if (!r || r.mark !== c.mark) return { c, r: { status: 'pending', line: `The movie is being compared with the movie of ${c.names.before}.` } };
    return { c, r: r.changed_not_said && soundDiffers(v, c.before) ? soundSaid(r) : r };
  }
  // The comparison as a read gives it. 'counts': where it stands, one line and the counts.
  // 'full' (the owner, one version): the whole answer too, with the words of the two files.
  // 'agent': the counts and the flagged stretches by number and seconds, no line and no word,
  // and nothing at all for a version with no movie of its own.
  function compareOut(v, how = 'counts') {
    const x = compareNow(v);
    if (!x) return null;
    const { c, r } = x;
    if (how === 'agent') return state.previews[v.id] ? { status: r.status, ...(r.status === 'done' ? { counts: countsOf(r), stretches: flaggedOf(r) } : {}) } : null;
    const head = { status: r.status, before: { id: c.before.id, version: c.before.version, branch: c.before.branch ?? null }, line: compareLine(c.names, r) };
    if (r.status !== 'done') return { ...head, ...(r.at ? { at: r.at } : {}) };
    const { status: _s, mark: _m, version: _v, before: _b, line, at, ran, took_ms: took, measured_at: measured, picture_only: _o, changed_not_said: _c, said_not_changed: _n, ...rest } = r;
    return {
      ...head, counts: countsOf(r), measured_at: measured, at, ran, took_ms: took,
      ...(how === 'full' ? { measured_line: line, ...withWords(rest, { lists: v, listsBefore: c.before }) } : {}),
    };
  }

  // What a shot says under why, method, join or liked: what its own file gives; else what the
  // matched shot of the version before says, and so on back to the file that first wrote it;
  // nothing when a file on the way says false there. { text, from: null or { v, shot } }, or null
  // (for liked, text is what the file reports: { said, quote?, reported_by }).
  function saidBy(v, i, field) {
    let cur = v;
    let at = i;
    const seen = new Set([v.id]);
    for (;;) {
      const s = cur.shots[at];
      if (s[field]) return { text: s[field], from: cur === v ? null : { v: cur, shot: at + 1 } };
      if (s.stops?.includes(field)) return null;
      const link = linkOf(cur);
      if (!link.before || seen.has(link.before.id)) return null;
      const j = link.to[at];
      // A why and a liked belong to the shot. A method and a join say how it is cut against its
      // neighbours, so they are taken over only while the shot and both its neighbours are as
      // they were.
      if (j === null || (BY_NEIGHBOURS.has(field) && !steady(link.now, link.was, link.to, link.changes, at))) return null;
      seen.add(link.before.id);
      cur = link.before;
      at = j;
    }
  }
  // Everything a version's reads say about the version before, worked out once for each state.
  function changesFor(v) {
    const d = derivedNow();
    let out = d.outs.get(v.id);
    if (!out) {
      const link = linkOf(v);
      const said = v.shots.map((_, i) => ({ why: saidBy(v, i, 'why'), method: saidBy(v, i, 'method'), join: saidBy(v, i, 'join'), liked: saidBy(v, i, 'liked') }));
      const removed = link.before ? removedOf(link.was, link.to) : [];
      // Shots the version before had with a liked that are gone here, or whose range changed.
      const lost = [];
      if (link.before) {
        for (const j of removed) {
          const g = saidBy(link.before, j, 'liked');
          if (g) lost.push({ j, i: null, how: 'removed', g });
        }
        link.changes.forEach((x, i) => {
          if (x.change !== 'trimmed' && !x.trimmed) return;
          const g = saidBy(link.before, x.was, 'liked');
          if (g) lost.push({ j: x.was, i, how: 'trimmed', g });
        });
        lost.sort((a, b) => a.j - b.j);
      }
      const count = (c) => (link.before ? link.changes.filter((x) => x.change === c).length : null);
      out = {
        link, said, removed, lost,
        // With no version before there is nothing to count: those are null, not 0.
        counts: {
          whys: v.shots.filter((s) => s.why).length, whys_carried: said.filter((x) => x.why?.from).length,
          new: count('new'), same: count('same'), adjusted: count('adjusted'), trimmed: count('trimmed'), moved: count('moved'),
          removed: link.before ? removed.length : null,
          liked: said.filter((x) => x.liked).length, lost_liked: link.before ? lost.length : null,
        },
      };
      d.outs.set(v.id, out);
    }
    return out;
  }
  // A reason as the owner reads it: hidden until the pick, when that rule is on, for the version
  // read and for the version it was first written in.
  const reasonOut = (g, ...vs) => (!g ? null : [...vs, ...(g.from ? [g.from.v] : [])].every(shownTo) ? g.text : HIDDEN);
  const fromOut = (g) => ({ version: g.from.v.version, shot: g.from.shot, id: g.from.v.id });
  // What an agent reported the owner said he liked about a shot: { said, quote?, reported_by }.
  // It is the agent's report and not the owner's own record: it is shown and counted, and
  // nothing here reads it as his verdict.
  const likedOut = (g) => (g ? { ...g.text } : null);
  const likedLine = (v, c) => `${plural(c.lost.length, 'shot')} the owner liked in ${nameOf(c.link.before)} ${c.lost.length === 1 ? 'was' : 'were'} removed or trimmed in ${nameOf(v)}`;
  const rangeOut = (s) => ({ source_in_s: timed(s) ? round6(s.in) : null, source_out_s: timed(s) ? round6(s.out) : null });
  // A shot with a liked in the version before that is gone or trimmed here: what it was, its range
  // then and now, what was said, and where that was first written.
  function lostOut(c, x) {
    const b = c.link.was[x.j];
    const n = x.i === null ? null : c.link.now[x.i];
    return {
      shot: x.j + 1, row: b.row ?? String(x.j + 1), how: x.how, what: b.what ?? null, media: b.media ?? null, clip: b.asset ?? null,
      was: rangeOut(b), now: n ? { shot: x.i + 1, row: n.row ?? String(x.i + 1), ...rangeOut(n) } : null,
      ...likedOut(x.g), liked_from: x.g.from ? fromOut(x.g) : { version: c.link.before.version, shot: x.j + 1, id: c.link.before.id },
    };
  }
  // A shot of the version before that this version no longer has, as that version had it.
  function removedOut(v, c, j) {
    const b = c.link.before;
    const s = c.link.was[j];
    const why = saidBy(b, j, 'why');
    return {
      shot: j + 1, row: s.row ?? String(j + 1), media: s.media ?? null, clip: s.asset ?? null, what: s.what ?? null,
      why: reasonOut(why, v, b), ...(why?.from ? { why_from: fromOut(why) } : {}),
      ...rangeOut(s), keep: s.keep === true, liked: likedOut(saidBy(b, j, 'liked')),
    };
  }
  // For the owner: the counts, the version before, the shots that are gone, and the shots with a
  // liked that are gone or trimmed.
  function sinceOut(v) {
    const c = changesFor(v);
    const b = c.link.before;
    return {
      ...c.counts,
      before: b ? { id: b.id, version: b.version, branch: b.branch ?? null, by: c.link.by } : null,
      ...(c.link.line ? { before_line: c.link.line } : {}),
      removed_shots: c.removed.map((j) => removedOut(v, c, j)),
      lost_liked_shots: c.lost.map((x) => lostOut(c, x)),
      ...(c.lost.length ? { liked_line: likedLine(v, c) } : {}),
    };
  }
  // What the checks on a version's movie say, for the owner: null with no movie that plays.
  function movieChecksOut(v) {
    const p = state.previews[v.id];
    if (!p || p.status !== 'ready') return null;
    if (!p.checks) return { status: 'pending', line: 'The movie is being checked.' };
    return { ...p.checks, line: checks.movieLine(nameOf(v), p.checks) };
  }
  // A version's rendered pieces, each with whether its file is in the followed folder.
  function piecesOut(v) {
    if (!v.pieces) return null;
    const seen = pieceFiles.get(v.id)?.found ?? null;
    return v.pieces.map((p, i) => ({
      ...p, found: seen ? Boolean(seen[i]) : null,
      ...(seen?.[i] ? {} : { line: seen ? `the file names "${p.file}" for this piece, and no such movie is in the followed folder` : 'cut0 has not looked for this piece: its folder is not followed now' }),
    }));
  }
  // For the owner, beside what changed in the shots: the version's titles, rendered pieces and
  // meant changes in full, which titles and pieces appeared, went or moved, the two checks, and
  // its movie against the movie of the version before (the whole answer when one version is read).
  function moreOut(v, compare = 'counts') {
    const l = listsFor(v);
    return {
      titles: v.titles ?? null, pieces: piecesOut(v), meant: v.meant ?? null,
      titles_changed: l.titles, pieces_changed: l.pieces,
      edit_table: tableFor(v)?.out ?? null, movie_checks: movieChecksOut(v), movie_compare: compareOut(v, compare),
    };
  }
  // For an agent: the counts, what happened to each shot by its number in the file, and where
  // a liked is reported, when or where it was said (never the owner's quoted words). No reason,
  // no other word of the file, no name and no path.
  function countsOut(v) {
    const c = changesFor(v);
    const said = (g) => safeText(g.text.said);
    const l = listsFor(v);
    const sizes = (x) => ({ appeared: x.appeared.length, gone: x.gone.length, moved: x.moved.length });
    const shown = SHOWN.map((k) => [k, v.shots.filter((s) => s[k] !== undefined).length]);
    const t = tableFor(v)?.out ?? null;
    const m = movieChecksOut(v);
    const cmp = compareOut(v, 'agent');
    const seen = pieceFiles.get(v.id)?.found ?? null;
    return {
      shots: v.shots.length, ...c.counts,
      changes: v.shots.map((_, i) => ({ shot: i + 1, change: c.link.before ? c.link.changes[i].change : null, ...(c.said[i].liked ? { liked: said(c.said[i].liked) } : {}) })),
      lost_liked_shots: c.lost.map((x) => ({ shot: x.j + 1, how: x.how, said: said(x.g) })),
      // Counts only, and only of what there is: how many shots give each of these, how long
      // each list the file gives is, how many titles and pieces appeared, went or moved, and how
      // much each check found.
      ...(shown.some(([, n]) => n) ? { shown: Object.fromEntries(shown) } : {}),
      ...(v.titles ? { titles: v.titles.length } : {}), ...(v.pieces ? { pieces: v.pieces.length } : {}), ...(v.meant ? { meant: v.meant.length } : {}),
      ...(v.pieces && seen ? { pieces_missing: seen.filter((x) => !x).length } : {}),
      ...(v.pieces?.some((p) => !p.shots) ? { pieces_not_known: v.pieces.filter((p) => !p.shots).length } : {}),
      ...(l.titles ? { titles_changed: sizes(l.titles) } : {}), ...(l.pieces ? { pieces_changed: sizes(l.pieces) } : {}),
      ...(t ? { edit_table: { status: t.status, rows: t.rows ?? null, faults: t.faults ?? null, warnings: t.warnings ?? null } } : {}),
      ...(m ? { movie_checks: { status: m.status, findings: m.total ?? null, kinds: m.kinds ?? null } } : {}),
      ...(cmp ? { movie_compare: cmp } : {}),
    };
  }
  // Whether no shot of a version has a reason, written in its file or carried.
  const noWhy = (v) => { const n = changesFor(v).counts; return n.whys + n.whys_carried === 0; };
  let index = { ver: -1, map: new Map() };
  const ofBranch = (branch) => {
    if (index.ver !== ver) index = { ver, map: new Map([...versions.values()].filter((v) => v.branch).map((v) => [v.branch, v])) };
    return index.map.get(branch) ?? null;
  };
  function versionOut(v) {
    const on = switches.folders.get(v.folder);
    return {
      id: v.id, project: v.project, folder: v.folder, file: v.file, part: v.part, version: v.version, title: v.title ?? null,
      branch: v.branch ?? null, scene: v.scene ?? null, scene_name: v.scene_name ?? null,
      ...(v.branch ? {} : { unplaced: v.unplaced ?? 'it is not placed yet' }),
      by: v.by ?? null, shots: v.shots.length, missing: missingOf(v), unusable: unusableOf(v), ...sinceOut(v), ...moreOut(v), line: shownTo(v) ? v.line ?? null : HIDDEN,
      ...(refusedOf(v) ? { refused: `cut0 plays this version from its movie only, not from its own clips: ${refusedOf(v)}` } : {}),
      ...recOut(v),
      fcp: v.fcp ?? null, ...listOut(v), first: v.first, changed: v.time, revisions: v.revisions, followed: on?.on === true && on.project === v.project,
      preview: playOf(v), ...(v.left_out?.length ? { left_out: v.left_out } : {}),
    };
  }

  // ---------- the whole films ----------

  // Which films there are and which version of each part it has now is read from the log (version-shots.mjs
  // filmsOf); when a file that says no time itself was saved is known here alone.
  const placeKey = (v) => v.scene ?? `name:${nameKey(v.part)}`;
  const filmOut = (f) => ({ id: f.id, name: f.name, at: new Date(f.made).toISOString() });
  // What a version made of an edit list says beside the rest: when it was saved, whether it is the one being
  // worked on, a try, sent, or one the person said no to.
  const listOut = (v) => ({ ...(v.saved ? { saved: new Date(v.saved).toISOString() } : {}), ...Object.fromEntries(['working', 'tried', 'sent', 'rejected'].filter((k) => v[k]).map((k) => [k, true])) });
  const filmsOut = (project) => filmsOf(project).films.map((f, i, all) => ({
    id: f.id, project, name: f.name, ...(f.also.length ? { also: f.also } : {}), made: new Date(f.made).toISOString(), ...(f.working ? { working: true } : {}), ...(f.sent ? { sent: true } : {}), ...(f.rejected ? { rejected: true } : {}),
    parts: [...f.parts.values()].map((id) => versions.get(id)).filter(Boolean).sort((a, b) => (f.in_order ? 0 : inPlay(a.part, b.part)))
      .map((v) => ({ part: v.scene_name ?? v.part, scene: v.scene ?? null, branch: v.branch ?? null, version: v.version, changed: !!all[i + 1] && all[i + 1].parts.get(placeKey(v)) !== v.id })),
  }));

  const FOLDER_PROBLEM = {
    gone: 'the folder is gone, or is no longer a folder',
    truncated: 'the folder holds more version files, previews or folders than cut0 looks at in one folder: the newest files were looked at, some older ones were not',
  };
  // An edit list cut0 shows nowhere, for the agent that saved it: by its name alone, never its path.
  const unreadOut = (file, x) => ({ id: `list:${sha(`${file}\0${x.unsure}`).slice(0, 16)}`, name: stemOf(file), why: x.unsure, ...(x.loose ? { loose: true } : {}) });
  // Whether a list that names no part of the film is somebody's own, and nothing is missing by it: one beside the folder a
  // project says its parts lie in, or under the name of a cut that was sent (the list of its shots, which they asked for).
  const ofTheirs = (root, file, fmt) => {
    const lies = (dir) => { const at = path.relative(path.resolve(root, dir), file); return at !== '' && !at.startsWith('..') && !path.isAbsolute(at); };
    return (['file', 'store'].includes(fmt?.source) && !!fmt.parts_dir && !lies(fmt.parts_dir)) || (!!fmt?.sent_dir && fs.existsSync(path.join(root, fmt.sent_dir, stemOf(file))));
  };
  const theirsIn = (root, project) => { const { at, fmt } = formatIn(root, project); return (file) => ofTheirs(at, file, fmt); };
  // The edit lists of a folder that were saved after the newest version read in it, could not be read, and
  // wait for a day or more; none while what is saved there is read.
  const DAY_MS = 24 * 3600000;
  function unreadSince(root) {
    const here = Object.entries(state.files).filter(([file]) => file.startsWith(root + path.sep));
    const newest = Math.max(0, ...here.filter(([, x]) => x.id && !x.unsure && !x.problem).map(([, x]) => x.mtime));
    const waits = here.filter(([, x]) => x.unsure && !x.loose && x.mtime > newest).map(([file, x]) => ({ file, mtime: x.mtime, why: x.unsure })).sort((a, b) => a.mtime - b.mtime);
    return waits.length && now() - waits[0].mtime >= DAY_MS ? waits : [];
  }
  // Every file that cannot be used and every version in no part, each with its id (a file's id is
  // the id its version has or would have; null for a folder itself).
  function problemsOf(mine = () => true) {
    const problems = [];
    for (const [folder, sw] of switches.folders) {
      if (!sw.on || !mine(sw.project)) continue;
      if (folderProblems.has(folder)) problems.push({ id: null, folder, project: sw.project, file: null, kind: folderProblems.get(folder), reason: FOLDER_PROBLEM[folderProblems.get(folder)] });
      const unread = unreadSince(folder);
      if (unread.length) problems.push({ id: null, folder, project: sw.project, file: null, kind: 'unread', reason: `${unread.length === 1 ? 'the newest edit list here cannot be read as a version' : `the ${unread.length} newest edit lists here cannot be read as versions`}: ${unread.at(-1).why}` });
      for (const [file, f] of Object.entries(state.files)) {
        if (f.problem && file.startsWith(folder + path.sep)) problems.push({ id: f.id ?? null, folder, project: sw.project, file: path.relative(folder, file), reason: f.problem, ...(f.id && versions.has(f.id) ? { version: f.id } : {}) });
      }
    }
    for (const v of versions.values()) {
      if (mine(v.project) && !v.branch && !wasWork(v) && !problems.some((p) => p.version === v.id)) problems.push({ id: v.id, folder: v.folder, project: v.project, file: v.file, version: v.id, reason: v.unplaced ?? 'it is not placed yet' });
    }
    // A warning, never a refusal: shots with a liked in the version before, removed or trimmed here.
    for (const v of versions.values()) {
      if (!mine(v.project)) continue;
      const c = changesFor(v);
      if (c.lost.length) problems.push({ id: v.id, folder: v.folder, project: v.project, file: v.file, version: v.id, warning: true, reason: likedLine(v, c) });
      // Warnings too: what the checker finds in the edit table the file names, and one line for
      // each kind of thing the checks on its movie found.
      const at = { id: v.id, folder: v.folder, project: v.project, file: v.file, version: v.id, warning: true };
      const t = tableFor(v);
      if (t?.problem) problems.push({ ...at, check: 'edit table', reason: t.problem });
      const m = state.previews[v.id]?.status === 'ready' ? state.previews[v.id].checks : null;
      if (m) for (const x of checks.movieProblems(nameOf(v), m)) problems.push({ ...at, check: 'movie', ...(x.kind ? { kind: x.kind, count: x.count } : {}), reason: x.reason });
      // And one line for each kind of thing its movie shows against the movie of the version
      // before that its file does not say, or that its file says and the movie does not show.
      const cmp = compareNow(v);
      if (cmp) for (const x of compareProblems(cmp.c.names, cmp.r)) problems.push({ ...at, check: 'movie compare', ...(x.kind ? { kind: x.kind, count: x.count } : {}), reason: x.reason });
    }
    return problems;
  }
  // For the owner's live stream, as its work_folders state: counts, the newest versions and
  // problems by id, and a mark that changes with anything in them. No path and no file name.
  function streamState() {
    const on = [...switches.folders.values()].filter((sw) => sw.on).length;
    const all = [...versions.values()].sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0));
    const plays = (v) => state.previews[v.id]?.status === 'ready';
    // Whether a movie that plays has been checked: pending, done or failed; null with no such movie.
    const checked = (v) => (plays(v) ? state.previews[v.id].checks?.status ?? 'pending' : null);
    // Where its comparison with the movie of the version before stands; null with no movie of
    // its own or no version before.
    const compared = (v) => (state.previews[v.id] ? compareNow(v)?.r.status ?? null : null);
    // A movie is announced as ready only when its checks and its comparison have ended: until
    // then it is pending here, as it is while it is looked at.
    const play = (v) => (plays(v) && (checked(v) === 'pending' || compared(v) === 'pending') ? 'pending' : state.previews[v.id]?.status ?? null);
    const problems = problemsOf().map((p) => ({ id: p.id, project: p.project, reason: p.reason }));
    const none = all.filter(noWhy).length;
    return {
      on, versions: all.length, no_why: none, problems: problems.length,
      mark: sha(JSON.stringify([on, all.map((v) => [v.id, v.branch ?? null, v.revisions, v.time, play(v), state.previews[v.id]?.mtime ?? null, checked(v), compared(v)]), problems, [...begun.values()]])).slice(0, 12),
      newest: all.slice(0, STREAM_LIST).map((v) => ({ id: v.id, project: v.project, branch: v.branch ?? null, part: v.part, version: v.version, revisions: v.revisions, changed: v.time, preview: play(v), checks: checked(v), compare: compared(v) })),
      problem_list: problems.slice(0, STREAM_LIST),
      line: `${plural(on, 'folder')} ${on === 1 ? 'is' : 'are'} followed, ${plural(all.length, 'version')} found${none ? ` (${none} with no why on any shot)` : ''}, ${plural(problems.length, 'problem')}.`,
    };
  }

  // The Claude Code name a followed folder's path dashes to, when the Claude Code folders read
  // lists a folder of that name, else null: first the path as it was given (the one a folder
  // followed by its name was found under), then its real path.
  function claudeNames() {
    let listed;
    return (folder, given) => {
      listed ??= places?.names() ?? new Set();
      return [given, folder].filter((p) => typeof p === 'string').map(folderNameOf).find((n) => listed.has(n)) ?? null;
    };
  }

  function view(project) {
    const mine = (p) => !project || p === project;
    const claudeName = claudeNames();
    const folders = [...switches.folders].filter(([, sw]) => mine(sw.project)).map(([folder, sw]) => ({
      folder, project: sw.project, on: sw.on, since: sw.since, maker: `${SOURCE}-${sw.first}`,
      claude_code_folder: claudeName(folder, sw.given),
      versions: [...versions.values()].filter((v) => v.folder === folder && v.project === sw.project).length,
    }));
    const list = [...versions.values()].filter((v) => mine(v.project) && !wasWork(v)).sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0)).map(versionOut);
    const problems = problemsOf(mine);
    const on = folders.filter((f) => f.on).length;
    // Versions with no why on any shot, written or carried: allowed, and counted so the board can say it.
    const none = list.filter((v) => v.whys + v.whys_carried === 0).length;
    return {
      ...(project ? { project } : {}), folders, versions: list, films: [...new Set(folders.map((f) => f.project))].flatMap(filmsOut), no_why: none, problems,
      line: `${plural(on, 'folder')} ${on === 1 ? 'is' : 'are'} followed, ${plural(list.length, 'version')} found${none ? ` (${none} with no why on any shot)` : ''}, ${plural(problems.length, 'problem')}.`,
    };
  }

  // What a shot says, for the owner: its why, method and join, each with where it was first
  // written when its own file does not give it.
  function saidOut(said, v) {
    return {
      why: reasonOut(said.why, v), ...(said.why?.from ? { why_from: fromOut(said.why) } : {}),
      method: said.method?.text ?? null, ...(said.method?.from ? { method_from: fromOut(said.method) } : {}),
      join: said.join?.text ?? null, ...(said.join?.from ? { join_from: fromOut(said.join) } : {}),
      liked: likedOut(said.liked), ...(said.liked?.from ? { liked_from: fromOut(said.liked) } : {}),
    };
  }
  function changeOut(link, i) {
    if (!link.before) return { change: null };
    const c = link.changes[i];
    if (c.change === 'new') return { change: 'new' };
    const b = link.was[c.was];
    return {
      change: c.change, ...(c.trimmed ? { trimmed: true } : {}), ...(c.adjusted ? { adjusted: c.adjusted } : {}),
      // The shot it was: its place and range there, and what it had of what is adjusted here.
      was: {
        shot: c.was + 1, row: b.row ?? String(c.was + 1), source_in_s: timed(b) ? round6(b.in) : null, source_out_s: timed(b) ? round6(b.out) : null,
        ...Object.fromEntries((c.adjusted ?? []).map((k) => [k, b[k]])),
      },
    };
  }

  // What cut0 finds of the editing techniques in a followed version, kept until the log or a file moves.
  const techniquesRead = { key: null, map: new Map() };
  function techniquesOf(v, ctx, film, sigMap = null) {
    const key = `${store.head().hash}\0${ver}`;
    if (techniquesRead.key !== key) { techniquesRead.key = key; techniquesRead.map = new Map(); }
    const p = state.previews[v.id];
    if (!techniquesRead.map.has(v.id)) techniquesRead.map.set(v.id, techniquesInFile({ store, ctx, film, v, signals: sigMap, movieFps: typeof p?.fps === 'number' && p.fps > 0 ? p.fps : null }));
    return techniquesRead.map.get(v.id);
  }

  // The shots of a followed version, in the order the file gives them: null when the version asked
  // for is not a followed one (the caller then reads it as any other version).
  const shotsCache = { key: null, map: new Map() };
  // reader: an agent is given no word of the file and nothing of footage held back, only where it plays.
  function shots(project, ref, { limit = 1000, reader = OWNER_READER } = {}) {
    const want = String(ref ?? '').trim();
    const v = /^wf[0-9a-f]{12}$/.test(want) ? versions.get(want)
      : /^b\d+$/.test(want) ? ofBranch(want) : null;
    if (!v || v.project !== project) return null;
    if (!reader.owner) return shotsForAgent(v, limit, reader);
    const key = `${store.head().hash}\0${ver}`;
    if (shotsCache.key !== key) { shotsCache.key = key; shotsCache.map = new Map(); }
    let full = shotsCache.map.get(v.id);
    if (!full) {
      const { ctx, film } = filmNow(store, project, OWNER_READER);
      const list = matched(v);
      const clips = new Set(list.map((s) => s.asset).filter(Boolean));
      const sigMap = loadShotSignals(db, project, clips);
      const told = shownTo(v);
      const since = changesFor(v);
      const p = state.previews[v.id];
      // Shots are placed by their rec frames when the file gives them and a frame rate is known:
      // rec then says each shot's length and place, whatever its in and out. Else by in and out.
      const place = placeFor(v);
      const movieFps = typeof p?.fps === 'number' && p.fps > 0 ? p.fps : null;
      const fps = place.placed ? place.fps : movieFps;
      // The movie begins this far into the part: at its start unless the file says otherwise.
      const from = v.preview_from_s ?? 0;
      const { times, length, stop } = filmTimes(list, place);
      const out = list.map((s, i) => {
        const has = timed(s);
        const [filmIn, filmOut] = times[i];
        let frames = {};
        if (place.placed) {
          frames = { part_in_frame: s.rec[0], part_out_frame: s.rec[1], film_in_frame: s.rec[0] - place.first, film_out_frame: s.rec[1] - place.first, film_frames: s.rec[1] - s.rec[0], fps: round6(fps) };
        } else {
          if (fps && filmIn !== null && filmOut !== null) frames = { film_in_frame: Math.round(filmIn * fps), film_out_frame: Math.round(filmOut * fps), film_frames: Math.max(0, Math.round(filmOut * fps) - Math.round(filmIn * fps)), fps };
        }
        const partIn = place.placed ? round6(s.rec[0] / fps) : null;
        const partOut = place.placed ? round6(s.rec[1] / fps) : null;
        const gone = !s.asset || !!s.unusable;
        const base = {
          index: i + 1, row: s.row ?? String(i + 1), kind: 'clip', scene: v.scene ?? null, scene_name: v.scene_name ?? null, version: v.branch ?? v.id,
          clip: s.asset ?? null,
          ...(gone ? { missing: true, missing_line: s.unusable ?? (clipMatch(project, s.media, s).more ? MORE_LINE : NONE_LINE) } : {}),
          ...(s.as ? { clip_line: TYPE_LINE(s.as) } : {}),
          ...(s.unusable ? { unusable: true } : {}), media: s.media ?? null,
          source_in_s: has ? round6(s.in) : null, source_out_s: has ? round6(s.out) : null,
          // Where its own sound starts and ends on the clip, where the file says it is not with the picture.
          ...(has && s.sound_in !== undefined ? { sound_in_s: round6(s.sound_in) } : {}), ...(has && s.sound_out !== undefined ? { sound_out_s: round6(s.sound_out) } : {}),
          // A shot's length is its place's when rec places it, else its source range's.
          duration_s: place.placed ? round6((s.rec[1] - s.rec[0]) / fps) : has ? round6(s.out - s.in) : null,
          // From the start of the part, from the version's first shot, and in the version's movie.
          part_in_s: partIn, part_out_s: partOut, film_in_s: filmIn, film_out_s: filmOut,
          movie_in_s: place.placed ? round6(partIn - from) : null, movie_out_s: place.placed ? round6(partOut - from) : null,
          ...frames,
          // What the file does not give is null: a shot is kept with what it has.
          peak_s: s.peak !== undefined ? round6(s.peak) : null,
          // A why, method or join the file does not give is the matched shot's of the version
          // before, with where it was first written.
          what: s.what ?? null, ...saidOut(since.said[i], v),
          keep: s.keep === true,
          // How the shot is shown beyond its range, as the file gives it: null where it gives none.
          ...Object.fromEntries(SHOWN.map((k) => [k, s[k] ?? null])),
          // Against the version before: new, same, adjusted, trimmed or moved, and the shot it was there.
          ...changeOut(since.link, i),
        };
        if (!s.asset || !has) return base;
        const sigs = sigMap.get(s.asset) ?? null;
        const hold = ctx.mergedHoldOf(s.asset);
        const action = s.peak !== undefined ? round6(s.peak) : computeActionFrame(s.in, s.out, sigs, hold);
        return {
          ...base, action_frame_s: action,
          sample_still: { project, recipe: 'stills', of: { asset: s.asset, in: action, out: action }, count: 1 },
          crop: computeShotCrop(ctx.assetOf(s.asset) ?? store.getAsset(s.asset), s.in, s.out, sigs, hold, null),
        };
      });
      const missing = out.filter((s) => s.missing).length;
      const unusable = out.filter((s) => s.unusable).length;
      const absent = missing - unusable;
      const start = place.placed ? round6(place.first / fps) : null;
      full = {
        project, version: v.branch ?? v.id, scene: v.scene ?? null,
        followed: { id: v.id, part: v.part, version: v.version, title: v.title ?? null, by: v.by ?? null, changed: v.time, revisions: v.revisions, fcp: v.fcp ?? null, ...(v.branch ? {} : { unplaced: v.unplaced }) },
        line: told ? v.line ?? null : HIDDEN,
        ...(fps ? { fps: round6(fps), fps_from: place.placed ? place.from : 'movie' } : {}),
        placed_by: place.placed ? 'rec' : 'in and out', ...(place.line ? { rec_line: place.line } : {}),
        // Where the version starts and ends inside its part (known from rec alone), how long it is
        // from its first shot to the end of its last, and how far into the part its movie begins.
        start_s: start, end_s: place.placed ? round6(place.last / fps) : null, duration_s: length, preview_from_s: from,
        total_shots: out.length, missing_shots: missing, unusable_shots: unusable, shots: out,
        ...sinceOut(v), ...moreOut(v, 'full'),
        summary: `${plural(out.length, 'shot')} in the order the file gives them${length === null ? '' : ` (${length} s)`}`
          + (place.placed ? `, placed by their rec frames at ${round6(fps)} frames a second (${place.from === 'file' ? 'the file gives the rate' : "the project's own rate from Final Cut"})${start ? `, starting ${start} s into the part` : ''}` : '')
          + (place.line ? `; ${place.line}` : '')
          + (stop ? `; film times stop at shot ${stop}, which has no length in the file, so the length of the version is not known from its shots` : '')
          + (absent ? `; ${absent} of them ${absent === 1 ? 'is a piece' : 'are pieces'} cut0 does not have` : '')
          + (unusable ? `; the file does not say enough about ${unusable} of them to use ${unusable === 1 ? 'it' : 'them'}` : '')
          + (since.link.before ? `; against ${nameOf(since.link.before)}: ${since.counts.new} new, ${since.counts.trimmed} trimmed, ${since.counts.moved} moved, ${since.counts.removed} removed${since.counts.adjusted ? `, ${since.counts.adjusted} adjusted` : ''}` : '')
          + (since.counts.whys_carried ? `; ${plural(since.counts.whys_carried, 'reason')} carried from ${since.counts.whys_carried === 1 ? 'an earlier version' : 'earlier versions'}` : '')
          + (since.lost.length ? `; ${likedLine(v, since)}` : '')
          + (since.link.line ? `; ${since.link.line}` : '') + '.',
      };
      const read = techniquesOf(v, ctx, film, sigMap);
      full = withTechniques(full, read);
      // Against the version before, shot by shot, where both are known.
      if (since.link.before) full.techniques_changed = { against: since.link.before.branch ?? since.link.before.id, changes: differences(techniquesOf(since.link.before, ctx, film), read, since.link.to.flatMap((j, i) => (j === null ? [] : [[j + 1, i + 1]]))).map(changeSaid) };
      shotsCache.map.set(v.id, full);
    }
    // Its movie is looked up at each read: a signed address is never handed out stale.
    return { ...full, ...(full.shots.length <= limit ? {} : { shots: full.shots.slice(0, limit) }), preview: playOf(v) };
  }

  function shotsForAgent(v, limit, reader) {
    const ctx = createProjectContext(store, v.project, reader);
    const full = shots(v.project, v.id, { limit: Infinity });
    const list = full.shots.map((s) => {
      const held = s.clip && ctx.isAssetRangeHeld(s.clip, ...[s.source_in_s, s.source_out_s].map((x) => (x === null ? null : seconds(x))));
      return {
        index: s.index, kind: s.kind, scene: s.scene, version: s.version, ...(held ? { withheld: 'held' } : { clip: s.clip, ...(s.missing ? { missing: true } : {}), source_in_s: s.source_in_s, source_out_s: s.source_out_s }),
        duration_s: s.duration_s, film_in_s: s.film_in_s, film_out_s: s.film_out_s,
      };
    });
    const read = withTechniques({ project: full.project, version: full.version, scene: full.scene, duration_s: full.duration_s, total_shots: list.length, shots: list }, techniquesInFile({ store, ctx, film: filmForReader(ctx), v, movieFps: full.fps_from === 'movie' ? full.fps : null }));
    return { ...read, shots: read.shots.slice(0, limit) };
  }

  // For the story read (owner only): what a followed version adds to its option, and the versions
  // whose part matches no part of the film.
  const story = {
    version: () => ver,
    shots,
    // What the lists beside the versions say the person liked and turned down (moment-lists.mjs), for the owner.
    moments(project) {
      const on = [...switches.folders].filter(([, sw]) => sw.on && sw.project === project).map(([folder]) => folder + path.sep);
      return momentLists.of(Object.entries(state.files).filter(([file, x]) => x.moments && on.some((dir) => file.startsWith(dir))).map(([, x]) => x.moments));
    },
    // In which whole films each version stood: { films: Map(branch -> films, the newest first) }, a film as
    // { id, name, at }. Which of them the film has now is for the film itself to say (scene-tree.mjs filmOf).
    films: (project) => ({ films: new Map([...filmsOf(project).stands].map(([id, list]) => [versions.get(id).branch, list.map(filmOut)])) }),
    option(project, branch) {
      const v = ofBranch(branch);
      if (!v || v.project !== project) return null;
      const play = playOf(v);
      // Its picture is the first one of its movie, whatever cut0 has of its clips; of a movie that cannot
      // be played, the first shot cut0 has the clip of.
      const first = play?.status === 'failed' ? matched(v).find((s) => s.asset && !s.unusable && timed(s) && s.out > s.in) : null;
      const still = first ? { project, recipe: 'range', of: { asset: first.asset, in: round6(first.in), out: round6(Math.min(first.out, first.in + STILL_S)) } }
        : play && play.status !== 'failed' ? { movie: play.id } : null;
      return {
        preview: still ? { ...play, still } : play,
        followed: {
          id: v.id, part: v.part, version: v.version, title: v.title ?? null, line: shownTo(v) ? v.line ?? null : HIDDEN,
          shots: v.shots.length, missing: missingOf(v), unusable: unusableOf(v), ...sinceOut(v), ...moreOut(v), changed: v.time, revisions: v.revisions, fcp: v.fcp ?? null, ...listOut(v),
        },
      };
    },
    // What an agent may know of a followed version: counts, and what happened to each shot.
    counts(project, branch) {
      const v = ofBranch(branch);
      return v && v.project === project ? { followed: countsOut(v) } : null;
    },
    // What the check of a version's movie found in the movie itself: its silent and black stretches and
    // its loudness, times and numbers alone, so an agent may read it. Null for a version not followed.
    movieCheck(project, branch) {
      const v = ofBranch(branch);
      if (!v || v.project !== project) return null;
      const p = state.previews[v.id];
      if (p?.status !== 'ready') return { status: !p ? 'no movie' : p.status === 'failed' ? 'failed' : 'pending' };
      const c = p.checks;
      if (!c || c.status !== 'done') return { status: c?.status ?? 'pending' };
      const of = (kind) => c.findings.filter((f) => f.kind === kind).map((f) => ({ from_s: f.at_s, to_s: f.to_s ?? f.at_s, duration_s: round6((f.to_s ?? f.at_s) - f.at_s) }));
      return {
        status: c.measured ? 'done' : 'failed', at: c.at ?? null, duration_s: c.duration_s ?? null, loudness: c.loudness ?? null,
        silent_stretches: of('silent_stretch'), black_frames: of('black_frames'), ...(c.unsure?.length ? { unsure: c.unsure } : {}),
      };
    },
    // The versions of a film that are followed, newest first, by their branch.
    followedBranches: (project) => [...versions.values()].filter((v) => v.project === project && v.branch).sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0)).map((v) => v.branch),
    // The file a followed version is read from, and what it calls its part: for the engine's own use (stretches.mjs).
    fileOf: (project, branch) => { const v = ofBranch(branch); return v && v.project === project ? { file: path.join(v.folder, v.file), part: v.part } : null; },
    // For what an agent hears by itself (agent-loop/). Whether a folder of the film is followed.
    follows: (project) => [...switches.folders.values()].some((sw) => sw.on && sw.project === project),
    // The version in a file an agent saved a moment ago, read now and not at the next look: the same
    // reading, under the same switch, of the same files a look reads, and an old one that waits for a part
    // has one made for it. { version, problem, waits }: the version's id in the film (null while it waits
    // for a part, and then waits, as waitingSince gives it), or why the file cannot be used;
    // null for a file that holds no version, and for one in no followed folder of the film.
    look(project, file) {
      const ext = path.extname(String(file)).toLowerCase();
      if (stopping || busy || typeof file !== 'string' || !path.isAbsolute(file) || (ext !== '.json' && !LIST_EXT.has(ext))) return null;
      let real;
      try { real = fs.realpathSync.native(file); } catch { return null; }
      readSwitchesNow();
      const on = [...switches.folders].find(([root, sw]) => sw.on && sw.project === project && real.startsWith(root + path.sep) && stillAt(root));
      if (!on) return null;
      const [root, sw] = on;
      const rel = path.relative(root, real);
      if (ignoredIn(root, sw.project)(rel)) return null;
      const steps = rel.split(path.sep);
      if (steps.length - 1 > (maxDepth ?? MAX_DEPTH) || steps.some((x) => x.startsWith('.')) || steps.slice(0, -1).includes('node_modules')) return null;
      const st = plainFile(real);
      if (!st || st.size > MAX_FILE_BYTES) return null;
      busy = true;
      try {
        sync();
        if (ext === '.json') readFile(sw, root, { file: real, rel }, st, null);
        else {
          const rels = Object.keys(state.files).filter((x) => x !== real && x.startsWith(root + path.sep) && LIST_EXT.has(path.extname(x).toLowerCase())).map((x) => path.relative(root, x));
          editLists.begin();
          readList(sw, root, { file: real, rel, st }, editLists.around(sw.project, root, [...rels, rel], theirsIn(root, sw.project)));
          editLists.keepFilms(sw, root);
        }
        const v = versions.get(state.files[real]?.id);
        if (v && !v.branch && !state.files[real].problem) place(sw, v, parts.may(project, now()));
        save();
      } finally { busy = false; tell(); }
      const f = state.files[real];
      const v = f?.id ? versions.get(f.id) : null;
      if (f?.problem) return { version: null, problem: f.problem };
      if (f?.unsure) return { version: null, problem: null, unread: { ...unreadOut(real, f), ...(f.loose && theirsIn(root, sw.project)(real) ? { theirs: true } : {}) } };
      return v && (v.from === 'list' || LIST_EXT.has(ext) || v.hash === f.hash) ? { version: v.branch ?? null, problem: null, ...(v.branch ? {} : { waits: { id: v.id, state: v.turned } }) } : null;
    },
    // The edit lists of a film's folders that cut0 is not sure of, as look gives one: [{ id, name, why, loose }].
    // Not those that were there before cut0 looked, unless nothing newer came in since for a day.
    unreadLists(project, under = null) {
      const out = [];
      for (const [root, sw] of switches.folders) {
        if (!sw.on || sw.project !== project || !near(root, under)) continue;
        const ignored = ignoredIn(root, project); const theirs = theirsIn(root, project);
        const late = new Set(unreadSince(root).map((x) => x.file));
        for (const [file, x] of Object.entries(state.files)) {
          if (x.unsure && file.startsWith(root + path.sep) && !ignored(path.relative(root, file)) && !(x.loose && theirs(file)) && (!x.before || late.has(file))) {
            out.push(unreadOut(file, x));
          }
        }
      }
      return out;
    },
    // The finished films in the renders folders of a film that were never sent, by what the folder and the log (sent: the names of its cuts)
    // say, the newest first: [{ name, time }]. Not the movie of one part or of one version, and none that is still being written.
    unsentFilms(project, under = null, sent = []) {
      const out = new Map();
      for (const [root, sw] of switches.folders) {
        if (!sw.on || sw.project !== project || !near(root, under)) continue;
        const { at, fmt } = formatIn(root, project);
        const dir = path.join(at, fmt.previews_dir ?? 'renders');
        const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
        if (!real(dir)?.startsWith(real(root) + path.sep)) continue;
        const { films, last_sent: last } = listSentFilms(at, fmt);
        const known = new Set([...sent, ...films.map((f) => f.name), last ?? ''].map(filmKey));
        const parts = readFilmManifest(at, fmt)?.parts ?? [];
        const ofPart = parts.length > 1 ? parts.map((p) => filmKey(p.name)).filter(Boolean) : [];
        const movies = new Set([...parts.map((p) => p.preview_file), ...Object.values(state.previews).map((p) => p.file)]);
        const ignored = ignoredIn(root, project);
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          const file = path.join(dir, e.name); const { name, ext } = path.parse(e.name); const key = filmKey(name);
          if (!e.isFile() || e.name.startsWith('.') || !/^\.(?:mp4|mov|m4v)$/i.test(ext) || /-preview$/i.test(name) || !key || known.has(key)) continue;
          if (movies.has(file) || ignored(path.relative(root, file)) || ofPart.some((p) => key === p || key.startsWith(`${p}-`))) continue;
          const st = fs.statSync(file, { throwIfNoEntry: false });
          if (!st?.size || Date.now() - st.mtimeMs < WRITTEN_MS || out.get(key)?.time >= st.mtimeMs) continue;
          out.set(key, { name: name.replace(SIZES, ''), time: st.mtimeMs });
        }
      }
      return [...out.values()].sort((a, b) => b.time - a.time);
    },
    // Every followed folder looked at now, for an agent whose turn is ending.
    lookAgain() { if (!stopping && !busy) tick(true); },
    // The version file of a film an agent names, by its path or its name: { state, branch }, { problem }
    // when it cannot be read as a version, { more: n } when n files have the name, or null when none has.
    // stands: the part it was given for want of one of its name, { id, name }, which it may still leave.
    fileCalled(project, name) {
      const said = String(name).trim().normalize('NFC');
      if (!said || said.includes('\0')) return null;
      const files = [];
      for (const [root, sw] of switches.folders) {
        if (!sw.on || sw.project !== project) continue;
        for (const [file, f] of Object.entries(state.files)) if (f.id && file.startsWith(root + path.sep)) files.push({ f, rel: path.relative(root, file).normalize('NFC'), paths: [file, ...(sw.given ? [path.join(sw.given, path.relative(root, file))] : [])].map((x) => x.normalize('NFC')) });
      }
      const whole = path.normalize(said);
      const hits = [files.filter((x) => x.paths.includes(whole)), files.filter((x) => x.rel === whole), files.filter((x) => path.basename(x.rel) === said)].find((x) => x.length) ?? [];
      if (hits.length !== 1) return hits.length ? { more: hits.length } : null;
      const v = versions.get(hits[0].f.id);
      if (hits[0].f.problem || !v) return { problem: hits[0].f.problem ?? 'it holds no version' };
      return { state: v, branch: v.branch ?? null, ...(parts.free(project, v) ? { stands: { id: v.scene, name: store.sceneRow(project, v.scene).name } } : {}) };
    },
    // The versions of the film whose files say another thing since an event of the log, the oldest first.
    // under: only those in a folder that holds this one, or is inside it.
    changedSince(project, event, under = null) {
      return [...versions.values()].filter((v) => v.project === project && v.branch && !v.old && v.turned > event && near(v.folder, under)).sort((a, b) => a.turned - b.turned)
        .map((v) => ({ branch: v.branch, state: v.turned, time: v.time, by: v.by ?? null }));
    },
    // Those that wait since then because their files name no part of the film: { id, state }.
    waitingSince: (project, event, under = null) => [...versions.values()]
      .filter((v) => v.project === project && !v.branch && v.turned > event && near(v.folder, under) && parts.partOf(project, v.part).none).map((v) => ({ id: v.id, state: v.turned })),
    // What cut0 has to say of a version's file: numbers of shots alone, never a word of the file.
    said(project, branch) {
      const v = ofBranch(branch);
      if (!v || v.project !== project) return null;
      const root = v.folder;
      const { fmt } = formatIn(root, project);
      const beside = () => namedPreview(root, path.join(root, v.file), v.preview_named)
        ?? nowMovie(root, v)
        ?? ['.mp4', '.mov', '.m4v'].map((x) => path.join(path.dirname(path.join(root, v.file)), `${stemOf(v.file)}-preview${x}`)).find((f) => plainFile(f));
      const m = movieChecksOut(v);
      return {
        state: v.turned, time: v.time, shots: v.shots.length, line: Boolean(v.line) && !emptyLine(v), empty: emptyLine(v), before: linkOf(v).before?.branch ?? null,
        format: v.from === 'list' || LIST_EXT.has(path.extname(v.file ?? '').toLowerCase()) ? 'table' : 'json',
        reason_column: fmt.reason_column ?? 'note',
        no_why: changesFor(v).said.flatMap((x, i) => (x.why ? [] : [i + 1])),
        missing: matched(v).flatMap((s, i) => (!s.asset || s.unusable ? [i + 1] : [])),
        preview: state.previews[v.id]?.status ?? (beside() ? 'pending' : 'none'),
        movie: m && m.status !== 'pending' ? { findings: m.total ?? 0, kinds: m.kinds ?? {} } : null,
        kept: parts.kept(project, v),
      };
    },
    manifest(project) {
      for (const [root, sw] of switches.folders) {
        if (!sw.on || sw.project !== project) continue;
        const { at, fmt } = formatIn(root, project);
        const m = readFilmManifest(at, fmt);
        if (m) return { root: at, format: fmt, ...m };
      }
      return null;
    },
    // Whether a version's file says of no shot where its sound starts or ends, and nothing else tells cut0:
    // its clips have sound, and no Final Cut project it names holds the same cut.
    soundUnsaid(project, branch) {
      const v = ofBranch(branch);
      if (!v || v.project !== project || v.shots.length < 2 || v.shots.some((s) => s.sound_in !== undefined || s.sound_out !== undefined)) return false;
      if (!matched(v).some((s) => s.asset && kindsOf(store.getAsset(s.asset)).sound)) return false;
      if (!v.fcp?.sequence) return true;
      const { ctx, film } = filmNow(store, project, OWNER_READER);
      return !knowsSound(techniquesOf(v, ctx, film));
    },
    unplaced(project) {
      return [...versions.values()].filter((v) => v.project === project && !v.branch && !wasWork(v)).map((v) => ({
        id: v.id, kind: 'followed', status: 'unplaced', name: `${v.part} ${v.version}`, part: v.part, version: v.version, title: v.title ?? null,
        by: v.by ? { lane: v.by } : null, time: states.timeIn(v), question: null, context: null, options: [],
        shots: v.shots.length, missing: missingOf(v), preview: playOf(v),
        line: `${v.part} ${v.version} was found in a followed folder, and ${v.unplaced ?? 'it is not placed yet'}: it is not placed in any part.`,
      }));
    },
  };

  // For the engine's own use (keeps.mjs), never a read: a followed version's shots as its file gives
  // them now, matched to cut0's clips, with one frame in seconds (0 when no rate is known), the event
  // that last changed what the file says and the one that holds it; or null for any other version.
  function versionOf(project, branch) {
    const v = ofBranch(branch);
    if (!v || v.project !== project) return null;
    return {
      shots: matched(v), frame: frameOf(v), event: v.turned, read: v.event, folder: v.folder, name: v.version,
      // Why it is there, where its file says something, and what was asked for; the version its file says it is from.
      line: v.line && !emptyLine(v) ? v.line : null, asked: v.asked ?? null, from: namedBy(v)?.branch ?? null, tried: !!(v.from_version || v.from_list),
      list: listOf(v),
    };
  }
  // The list that stands for a version now, by its path, or null: the one its file names, else its own, else any that does.
  function listOf(v) {
    const of = editLists.listsOf(v.id);
    const own = v.edit_table_named ? namedPreview(v.folder, path.join(v.folder, v.file), v.edit_table_named, TABLE_EXT) : path.join(v.folder, v.file);
    return own && of.includes(own) ? own : of[0] ?? null;
  }

  return {
    tick: () => tick(), shots, story, serverOf, streamState, versionOf, clipOf,
    // The version a followed version is compared with, by its id in the film; undefined for any other.
    beforeOf(project, branch) {
      const v = ofBranch(branch);
      return v && v.project === project ? linkOf(v).before?.branch ?? null : undefined;
    },
    // For a film file (deliver/plan.mjs): the movie saved with a followed version as it is named now,
    // and when the version's own file was last saved. Null for any other version.
    movieFor(project, branch) {
      const v = ofBranch(branch);
      if (!v || v.project !== project) return null;
      return { file: state.previews[v.id]?.file ?? null, saved: plainFile(path.join(v.folder, v.file))?.mtime ?? null, from_s: v.preview_from_s ?? 0 };
    },
    // Why a shot of a followed version is there, as the owner may read it: { text }, text null when no
    // file says; undefined for any other version. The words are the owner's side alone.
    whyOf(project, branch, shot, was = null) {
      const v = ofBranch(branch);
      if (!v || v.project !== project) return undefined;
      // was: that shot as the file gave it earlier. When it says another thing now, only what it
      // said then is given.
      const is = v.shots[shot - 1];
      if (was && ['media', 'in', 'out', 'what', 'why'].some((k) => (was[k] ?? null) !== (is?.[k] ?? null))) return { text: was.why ? reasonOut({ text: was.why, from: null }, v) : null };
      return is ? { text: reasonOut(saidBy(v, shot - 1, 'why'), v) } : undefined;
    },
    draft: switchDraft,
    status: () => view(null),
    idle: async () => { while (jobs.size) await Promise.all([...jobs.values()]); },
    route(p, q) {
      if (p !== '/api/board/work-folders') return undefined;
      for (const k of q.keys()) if (k !== 'project') throw new Refusal({ field: k, fix: 'the work folders read takes project only.' });
      const project = q.get('project');
      if (project !== null) { checkProjectId(project, 'project'); store.needProject(project); }
      switched();
      return view(project);
    },
    start() {
      if (timer) return;
      stopping = false;
      if (stopper.signal.aborted) stopper = new AbortController();
      try { tick(); } catch (e) { log(`work folders: ${String(e?.stack ?? e).slice(0, 400)}`); }
      timer = setInterval(() => { try { tick(); } catch (e) { log(`work folders: ${String(e?.stack ?? e).slice(0, 400)}`); } }, everyMs);
      timer.unref?.();
    },
    async stop() {
      stopping = true;
      stopper.abort();
      if (timer) clearInterval(timer);
      timer = null;
      while (jobs.size) await Promise.all([...jobs.values()]);
      try { save(); } catch { /* the folders and the log rebuild it */ }
    },
  };
}
