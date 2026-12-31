// Turning cut0 on for a folder with one yes. The person says to their agent "use cut0" in the folder they
// work in. The agent runs `cut0 use` there (use.mjs), which looks at that folder on its side and sends what
// cut0 would do: hear the chat, follow the versions it saves, read in the footage. That is only a question.
// It gets an address (#/see/s4, links.mjs) the agent hands on, and the page it opens lists all of it, each
// with a tick that can be taken off, and one press that says yes to what is left.
//
// Nothing is on before that press, and only the person's press turns it on: it is an owner act of one name,
//
//   { op: 'turn_on', offer: 's4', seen, take: ['hear', 'follow', 'footage:0'] }
//
// which writes the acts there are already (ingest, work_folder, connect) beside an event of its own that
// names the question, all in one touch. take: [] says no. seen stands for what the page showed, so that the
// yes is for that and for nothing an agent asked since. cut0 reads nothing under a folder before it: what
// the page says is in a folder is what the agent counted there, and the page gives the folder's own path.
//
// A no is remembered, for the whole or for what was left out: the same thing is asked again only when the
// person asks for it (again). Footage the person took out of the film again (clips-out.mjs) counts as one, and
// comes back as they add a folder themselves. Footage an agent only found by looking is asked for while the
// film has none; after that the agent names it, or uses clips of it that cut0 does not have. What was asked
// and answered is kept beside the log; the yes itself is in it.
//
// Once the person has pressed Connect Claude (claude-code/every-folder.mjs), a chat of Claude Code is
// connected as it asks, with no press of its own, and the film opens on their screen with what was taken in
// and an Undo. That is so only for what changes nothing of theirs: a new film of its own, or the film this
// very folder had before; in the folder Claude Code itself runs in, which is asked of the Mac and not of the
// command (caller.mjs); and the footage inside that folder, while the disk has room. Everything else stays
// the one question: another folder, one in or around a known film's, footage from outside, a second new film
// of the same chat, and what they undid or said no to.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DAEMON, Refusal, checkProjectId, requestMeta, unknownFields } from '../refusal.mjs';
import { folderPlace } from '../ingest/place.mjs';
import { foldersOf, keepFolders, keptKeys } from '../agent-loop/connection.mjs';
import { writeScopeOf } from '../scene-work.mjs';
import { readSwitches } from '../work-folders/settings.mjs';
import { putLines } from '../claude-code/put-lines.mjs';
import { NOT_READ, outSaid } from './made.mjs';
import { PROGRAMS, connectProgram, filesOf, isProgram, planProgram, programName, withdraw } from './programs.mjs';
import { endLine } from '../agent-loop/lines.mjs';
import { SETTINGS, linesThere, planRemove, remove } from '../claude-code/hook-settings.mjs';
import { filmFrom } from '../board/first-facts.js';
import { roughly } from '../board/version-words.js';
import { filmAt, linkTo, permissionsAt } from '../links.mjs';
import { clock, listed, plain, plural } from '../agent-loop/words.mjs';
import { Said } from '../cli-said.mjs';
import { skipIn } from '../ingest/folder.mjs';
import { MOST_SKIPPED } from '../scan-rules.mjs';
import { SPEECH } from '../speech-switch.mjs';
import { createBusy } from './busy.mjs';
import { ensureOffers, leftOff, refusedIn } from './offers-kept.mjs';

export const SOURCE = 'setup';
const MOST_FOLDERS = 60;
const MOST_ITEMS = 6;
// How long one that was said no to still stands beside the film's chats.
const NO_MS = 7 * 24 * 3600 * 1000;
const DONE_MS = 24 * 3600 * 1000;
// A place of mostly pictures is not ticked from the start when reading it in takes this long, or when it holds
// this many: a shoot leaves hundreds on a card, thousands are an archive or something a program made.
const LONG_S = 3600;
const MANY_STILLS = 1000;
const OFFER = /^s\d{1,12}$/;
// Reading in writes a copy of each clip that plays, never larger than the clip and never over 20 Mb a second
// (media.mjs proxyRate), and pictures of it. This is the most that can be. Of what is free it may take a tenth.
const writes = (f) => Math.min(f.bytes || Infinity, f.seconds * 2.5e6 + f.stills * 3e6);
const ROOM = 10;
// How long a chat's film stays where it is when that chat runs cut0 use again.
const AGAIN_MS = 10 * 60 * 1000;
// The folders macOS makes in a home folder hold everything of a person's and are no film's own.
const USUAL = new Set(['Applications', 'Desktop', 'Documents', 'Downloads', 'Library', 'Movies', 'Music', 'Pictures', 'Public']);
// Which folder it is, whatever its name: macOS gives this number to no other.
const whichIs = (p) => { try { return String(fs.statSync(p, { bigint: true }).ino); } catch { return null; } };
const ofEverything = (p, home = os.homedir()) => { try { return path.dirname(p) === fs.realpathSync(home) && USUAL.has(path.basename(p)); } catch { return true; } };
const inside = (dir, root) => dir === root || dir.startsWith(root.endsWith(path.sep) ? root : root + path.sep);

const size = (bytes) => (bytes >= 1e12 ? `${(bytes / 1e12).toFixed(1)} TB` : bytes >= 1e9 ? `${Math.round(bytes / 1e8) / 10} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`);
const length = (s) => (s < 90 ? `${Math.max(1, Math.round(s))} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);

// signedIn(): whether the person has had cut0 open in a browser lately, or in the Mac app, which signs itself in.
// every: whether the person pressed Connect Claude. caller(port): the chat at the other end of a connection, or
// null. showThere(project): shows a film on a page of cut0 that is open, or says false; forward(url): opens cut0
// on the person's screen where none is. free(dir): the bytes free on its disk. ready(): footage is asked for, so cut0 may make
// its own program for looking at footage while the question is read; it looks at none of theirs for it. films: the
// questions about the films themselves, which have an address and a page of the same kind.
export function createOffers({
  store, films = null, signedIn = () => true, origin, dataDir, keyDir, connect, chatKeys, ingest, workFolders, log = () => {}, now = () => Date.now(),
  every = null, home = os.homedir(), caller = async () => null, forward = () => {}, showThere = () => false, free = (dir) => { const s = fs.statfsSync(dir); return s.bavail * s.bsize; }, ready = () => {},
}) {
  const { db } = store;
  store.atomic(() => ensureOffers(db));
  const q = {
    add: db.prepare("INSERT INTO setup_offers (state, project, title, folder, offer, time) VALUES ('waiting', ?, ?, ?, ?, ?)"),
    put: db.prepare('UPDATE setup_offers SET project = ?, title = ?, offer = ?, time = ? WHERE n = ?'),
    end: db.prepare('UPDATE setup_offers SET state = ?, answered = ?, answer = ? WHERE n = ?'),
    one: db.prepare('SELECT * FROM setup_offers WHERE n = ?'),
    waits: db.prepare("SELECT * FROM setup_offers WHERE state = 'waiting' AND folder = ? ORDER BY n DESC LIMIT 1"),
    last: db.prepare('SELECT * FROM setup_offers WHERE folder = ? ORDER BY n DESC LIMIT 1'),
    // What stands unanswered, what was said no to in the last days and not asked again since, and what was done to the
    // films themselves today, which one press undoes.
    stands: db.prepare("SELECT * FROM setup_offers o WHERE state = 'waiting' OR (state = 'no' AND answered >= ? AND NOT EXISTS (SELECT 1 FROM setup_offers n WHERE n.folder = o.folder AND n.n > o.n)) OR (state = 'yes' AND folder LIKE 'films:%' AND answered >= ?) ORDER BY state = 'waiting' DESC, n DESC LIMIT 12"),
    heard: db.prepare("SELECT offer, answer FROM setup_offers WHERE state = 'yes' AND project = ?"),
    here: db.prepare("SELECT project, offer, answer FROM setup_offers WHERE state = 'yes' AND folder = ? ORDER BY n DESC"),
    open: db.prepare("SELECT * FROM setup_offers WHERE state = 'waiting' AND folder = ?"),
    worked: db.prepare("SELECT 1 FROM events INDEXED BY events_owner WHERE actor_type = 'owner' AND project = ? AND kind NOT IN ('connector', 'connect', 'disconnect') LIMIT 1"),
    latest: db.prepare("SELECT * FROM setup_offers WHERE project = ? ORDER BY n DESC LIMIT 20"),
    event: db.prepare('SELECT kind, project, payload FROM events WHERE id = ?'),
    clip: db.prepare("SELECT 1 FROM main.asset_paths WHERE project = ? AND (path = ? OR path LIKE ? ESCAPE '\\') LIMIT 1"),
    out: db.prepare('SELECT o.path, e.time FROM main.folders_out o JOIN events e ON e.id = o.event WHERE o.project = ?'),
  };
  const busy = createBusy({ db });
  const keep = [dataDir, keyDir];
  const iso = () => new Date(now()).toISOString();
  const open = (row) => (row ? { ...row, id: `s${row.n}`, offer: JSON.parse(row.offer), answer: row.answer ? JSON.parse(row.answer) : null } : null);
  // A question about a folder by its id; one about the films themselves is `films`' (film-changes.mjs).
  const get = (id) => { const o = OFFER.test(id ?? '') ? open(q.one.get(Number(id.slice(1)))) : null; return o?.offer.changes ? null : o; };
  const followed = () => readSwitches(db, { folders: new Map(), last: 0 }).folders;

  // ---------- what is on already ----------

  // The program a chat was connected in, of a folder's row: null where it is not known.
  const programOf = (f) => f.program ?? (f.hooks !== false ? CLAUDE : null);
  const chatsIn = (folder) => keptKeys(keyDir).flatMap(({ lane }) => {
    const f = foldersOf(keyDir, lane).find((x) => x.folder === folder || (x.inside && inside(folder, x.folder)));
    return f && chatKeys.keyOf(lane) ? [{ lane, hooks: f.hooks !== false, program: programOf(f) }] : [];
  });
  // The chat that hears cut0 in a folder: { lane, hooks, program }, or null. in: which program asks, as a
  // question's hear says it: each has a chat of its own. One cut0 does not know counts as the one that is there,
  // and Claude Code goes on as one that was connected before cut0 kept that.
  const askedBy = (hear) => (hear ? hear.program ?? (hear.hooks ? CLAUDE : null) : null);
  const chatIn = (folder, by = null) => { const all = chatsIn(folder); return (by ? all.find((c) => c.program === by) ?? (by === CLAUDE ? all.find((c) => c.program === null) : null) : all[0]) ?? null; };
  // Which of several chats of a folder asks: the one it names, or the one its session was last heard as (agent-loop/told.mjs). Null where
  // that is not known, or where the session is known as more than one of them.
  function chatAsking(folder, { lane, session }) {
    const all = chatsIn(folder);
    if (lane !== undefined) return all.find((c) => c.lane === lane) ?? bad('lane', `${typeof lane === 'string' ? lane.slice(0, 60) : 'that'} is no chat of this folder.${all.length ? ` Here ${all.length === 1 ? 'is' : 'are'} ${all.map((c) => c.lane).join(', ')}.` : ''}`, 404);
    if (typeof session !== 'string' || !session || session.length > 200) return null;
    const of = new Set(db.prepare('SELECT DISTINCT lane FROM loop_places WHERE agent = ?').all(session).map((r) => r.lane));
    const mine = all.filter((c) => of.has(c.lane));
    return mine.length === 1 ? mine[0] : null;
  }
  // The chat whose folder holds another folder, and that one: a chat that works in there counts as it, once the
  // person said so.
  function chatAround(project, folder, by = null) {
    for (const { lane } of keptKeys(keyDir)) {
      if (!chatKeys.keyOf(lane) || writeScopeOf(store, lane)?.project !== project) continue;
      const f = foldersOf(keyDir, lane).find((x) => x.folder !== folder && inside(folder, x.folder) && (!by || programOf(x) === by));
      if (f) return { lane, folder: f.folder };
    }
    return null;
  }
  // What the person calls the chats of a film: by the program they know it as, where cut0 knows it, the
  // second of one program with a number. { lane: name }, also of one that was disconnected since.
  const CLAUDE = 'claude-code';
  const nameOfProgram = (id) => (id === CLAUDE ? 'Claude Code' : programName(id));
  const numberOf = (lane) => Number(/\d+$/.exec(lane)?.[0] ?? 0);
  function called(project) {
    const lanes = new Map();
    for (const row of q.heard.all(project)) { const by = askedBy(JSON.parse(row.offer).hear); const { chat } = JSON.parse(row.answer ?? '{}'); if (by && chat) lanes.set(chat, by); }
    for (const { lane } of keptKeys(keyDir)) { const by = foldersOf(keyDir, lane).map(programOf).find(Boolean); if (by && writeScopeOf(store, lane)?.project === project) lanes.set(lane, by); }
    const many = new Map();
    return Object.fromEntries([...lanes].sort(([a], [b]) => numberOf(a) - numberOf(b) || (a < b ? -1 : 1)).map(([lane, by]) => {
      const n = (many.get(by) ?? 0) + 1;
      many.set(by, n);
      return [lane, n > 1 ? `${nameOfProgram(by)} ${n}` : nameOfProgram(by)];
    }));
  }
  const followsIn = (project, folder) => [...followed()].some(([root, sw]) => sw.on && sw.project === project && inside(folder, root));
  const readIn = (project, folder) => !!store.getProject(project) && store.folders(project).some((f) => inside(folder, f.path));
  // Whether the film has a clip a version calls so: its path, or its name without the ending, since a clip
  // converted for the edit keeps that (version-shots.mjs).
  const hasClip = (project, name) => !!q.clip.get(project, name, `%/${path.basename(name).replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[\\%_]/g, '\\$&')}.%`);
  const hasFootage = (project) => !!store.getProject(project) && store.folders(project).some((f) => !f.reference);
  // The film a folder belongs to: of the chat there, of a folder followed there, of footage in it.
  function filmOf(folder, footage) {
    const chat = chatIn(folder);
    const of = chat && writeScopeOf(store, chat.lane)?.project;
    if (of) return of;
    for (const [root, sw] of followed()) if (sw.project && store.getProject(sw.project) && (inside(folder, root) || inside(root, folder))) return sw.project;
    // Else of footage that was in it.
    const films = store.listProjects().map((p) => p.id).reverse();
    const has = (ever) => films.find((id) => store.folders(id, { ever }).some((f) => inside(f.path, folder) || inside(folder, f.path) || footage.some((x) => inside(x, f.path))));
    return has(false) ?? has(true) ?? null;
  }
  // What each thing is called when it is remembered: itself and the folder it is about.
  const thingsOf = (o) => [
    ...(o.offer.hear ? [{ key: 'hear', on: [`hear:${o.folder}`] }] : []),
    ...(o.offer.follow ? [{ key: 'follow', on: [`follow:${o.offer.follow.folder}`] }] : []),
    ...o.offer.footage.map((f, i) => ({ key: `footage:${i}`, on: f.folders.map((x) => `footage:${x}`) })),
    ...(o.offer.speech ? [{ key: 'speech', on: [`speech:${o.project}`] }] : []),
  ];
  // Whether the chats of a film may be given what is said in its footage, and whether that can be asked for.
  const saidTo = (project) => store.settingsOf(project)[SPEECH] === true;
  const canAskWords = (project) => !saidTo(project);
  // When the person took a folder out of the film, or the one it is in; null while it is in or never was.
  const tookOut = (project, folder) => (readIn(project, folder) ? null : q.out.all(project).find((x) => inside(folder, x.path))?.time ?? null);
  const refusedAt = (name) => refusedIn(db, name);

  // ---------- the question ----------

  const bad = (field, fix, status) => { throw new Refusal({ field, fix }, status); };
  function folderIn(v, field) {
    if (typeof v !== 'string' || !v || v.length > 1024 || v.includes('\0') || !path.isAbsolute(v)) bad(field, `${field} is the absolute path of a folder on this Mac.`);
    const at = folderPlace(v, { keep });
    if (!at.dir) bad(field, 'that folder is not there.', 404);
    if (!at.named || at.disk || at.home) bad(field, field === 'footage' ? 'that is a whole disk or your home folder: name the folder in it that holds the footage.' : 'that is the whole disk or your home folder: run this in the folder the work on the film is in.');
    if (at.own) bad(field, 'that folder is cut0\'s own: run this in the folder the work on the film is in.');
    return at.real;
  }
  const placeOr = (v, other) => { try { return folderIn(v, 'folder'); } catch (e) { if (e instanceof Refusal) return other; throw e; } };
  const whole = (v, field) => { if (v === undefined || v === null) return 0; if (!Number.isFinite(v) || v < 0) bad(field, `${field} is a number, 0 or more.`); return Math.round(v); };
  function footageIn(list) {
    if (list === undefined) return [];
    if (!Array.isArray(list) || list.length > MOST_ITEMS) bad('footage', `footage lists up to ${MOST_ITEMS} places.`);
    return list.map((f) => {
      if (!Array.isArray(f?.folders) || !f.folders.length || f.folders.length > MOST_FOLDERS) bad('footage', `each place of footage names 1 to ${MOST_FOLDERS} folders.`);
      const folders = [...new Set(f.folders.map((x) => folderIn(x, 'footage')))];
      const leave = f.leave ?? [];
      // What reading it in leaves out, each by its whole path in one of the folders.
      if (!Array.isArray(leave) || leave.length > MOST_SKIPPED || !leave.every((x) => typeof x === 'string' && x.length <= 1024 && path.normalize(x) === x && folders.some((d) => x !== d && inside(x, d)))) bad('footage', `leave names up to ${MOST_SKIPPED} folders or files inside the place.`);
      for (const d of folders) skipIn(leaveOf({ leave }, d).skip);
      const uses = Array.isArray(f.uses) ? f.uses.filter((x) => typeof x === 'string' && x && x.length <= 500).slice(0, 200) : [];
      return {
        folders, ...(leave.length ? { leave } : {}), ...(uses.length ? { uses } : {}), ...(f.by === 'chat' ? { by: 'chat' } : {}),
        ...Object.fromEntries(['clips', 'stills', 'sounds', 'seconds', 'bytes'].map((k) => [k, whole(f[k], k)])),
        ...(f.about === true ? { about: true } : {}), ...(f.out && typeof f.out === 'object' ? { out: Object.fromEntries(Object.keys(NOT_READ).map((k) => [k, whole(f.out[k], `out.${k}`)])) } : {}),
      };
    });
  }

  // A question that waits, as the command that asked it reads it.
  const asked = (o, on, no = false) => ({
    state: 'waiting', id: o.id, folder: o.folder, url: linkTo(origin, [o.id]), project: o.project, title: o.title ?? store.getProject(o.project)?.title ?? o.project, made: o.title !== null,
    ...(no ? { no } : {}), on, signed: signedIn(), offers: thingsOf(o).map((t) => t.key), footage: o.offer.footage.length > 0 || hasFootage(o.project), ...Object.fromEntries(['clips', 'stills', 'sounds'].map((k) => [k, o.offer.footage.reduce((n, f) => n + (f[k] ?? 0), 0)])),
  });
  // What of the footage an agent found or named is asked for. A film that has footage is not asked about what
  // was only found by looking: a folder an agent works in fills with what it makes.
  function placesOf(footage, project, has) {
    const list = footage.filter((f) => !has || f.by === 'chat' || (f.uses ?? []).some((name) => !hasClip(project, name)))
      .map((f) => ({ ...f, folders: f.folders.filter((x) => !readIn(project, x)) })).filter((f) => f.folders.length);
    // A folder the chat named inside one that was found is in that one.
    return list.filter((f) => !list.some((o) => o !== f && f.folders.every((x) => o.folders.some((d) => x !== d && inside(x, d)))));
  }
  // The question that waits, with what is in its places now: files may still be arriving while nobody has answered. Nothing else of
  // it is another, and it was asked when it was.
  const COUNTS = ['clips', 'stills', 'sounds', 'seconds', 'about', 'bytes', 'out', 'leave'];
  function counted(had, footage) {
    const now = new Map(footage.map((f) => [f.folders.join('\n'), f])); const was = JSON.stringify(had.offer);
    const offer = { ...had.offer, footage: had.offer.footage.map((f) => { const n = now.get(f.folders.join('\n')); if (!n) return f; const kept = Object.fromEntries(Object.entries(f).filter(([k]) => !COUNTS.includes(k))); return { ...kept, ...Object.fromEntries(COUNTS.filter((k) => n[k] !== undefined).map((k) => [k, n[k]])) }; }) };
    const same = (x) => JSON.stringify(x.footage.map((f) => ['folders', ...COUNTS].map((k) => f[k] ?? null)));
    if (same(offer) === same(JSON.parse(was))) return had;
    q.put.run(had.project, had.title, JSON.stringify(offer), had.time, had.n); return get(had.id);
  }
  // What cut0 would do in a folder, asked of the person. Only the lead's key asks (cut0 use): what is on
  // already is left out, and so is what they said no to, unless they want to be asked again.
  // adds: footage alone, for a film that may be new (cut0 ingest with nobody at a terminal): it joins what
  // waits for an answer in this folder. stands: the question that waits here as it is, when there is one,
  // with its places counted anew. counts: that and nothing else, also where it was answered meanwhile.
  function propose(ctx, a = {}) {
    if (ctx?.lane !== 'lead') throw new Refusal({ field: 'token', fix: 'a folder is proposed with cut0 use, which the agent runs in it.' }, 403);
    const extra = unknownFields(a, ['folder', 'project', 'title', 'hear', 'follow', 'footage', 'again', 'adds', 'stands', 'counts', 'lane', 'session'], { what: 'a setup question' });
    if (extra.length) throw new Refusal(extra);
    const adds = a.adds === true;
    const footage = footageIn(a.footage);
    // Footage alone may be added from anywhere: where no film is worked in, the question is kept with it.
    const folder = adds && footage.length ? placeOr(a.folder, footage[0].folders[0]) : folderIn(a.folder, 'folder');
    if (a.project !== undefined) checkProjectId(a.project, 'project');
    const fresh = adds && a.project !== undefined && !store.getProject(a.project);
    if (a.project !== undefined && !fresh) store.needProject(a.project);
    const waits = open(q.waits.get(folder));
    const named = typeof a.title === 'string' && a.title.trim() ? a.title.replace(/\//g, ' ') : null;
    const near = fresh ? null : a.project ?? filmOf(folder, footage.flatMap((f) => f.folders)) ?? null;
    // A title nobody gave the film that is only near this folder asks for a film of its own. A folder with a chat
    // stays with that chat's film, also after the person gave it another title.
    const another = named && near && a.project === undefined && !chatIn(folder)
      && (store.getProject(near)?.title ?? near).trim().toLowerCase() !== filmFrom(named).title.trim().toLowerCase();
    const known = another ? null : near;
    const made = known ? null : fresh ? { id: a.project, title: named ? filmFrom(named).title : (waits?.project === a.project && waits.title) || a.project }
      : filmFrom(named ?? folder, store.listProjects({ undone: true }).map((p) => p.id));
    const project = known ?? made.id;
    if (a.hear?.program !== undefined && !isProgram(a.hear.program)) bad('hear', `hear.program is one of ${Object.keys(PROGRAMS).join(', ')}.`);
    const hear = a.hear ? { hooks: a.hear.hooks === true, ...(a.hear.program ? { program: a.hear.program } : {}) } : null;
    const by = askedBy(hear);
    const asking = chatAsking(folder, a);
    const chat = asking ?? chatIn(folder, by);
    const has = !!known && hasFootage(known);
    // Footage for another film than the question that waits here is a question of its own.
    const had = adds && waits?.project !== project ? null : waits;
    const offer = {
      hear: hear && !chat ? hear : null,
      follow: a.follow && !followsIn(project, folder) ? { folder, versions: whole(a.follow.versions, 'versions') } : null,
      footage: placesOf(footage, project, has),
    };
    const refused = [];
    if (a.again !== true) {
      const said = (names) => { const at = names.map(refusedAt).find(Boolean); if (at) refused.push(at); return at; };
      if (offer.hear && said([`hear:${folder}`])) offer.hear = null;
      if (offer.follow && said([`follow:${folder}`])) offer.follow = null;
      offer.footage = offer.footage.filter((f) => {
        const out = f.folders.map((x) => tookOut(project, x)).find(Boolean);
        if (out) refused.push(out);
        return !out && !said(f.folders.map((x) => `footage:${x}`));
      });
    }
    // What it would write is tried first, so that nobody says yes to what cannot be done.
    if (offer.hear?.program) try {
      if (PROGRAMS[offer.hear.program].home && !every?.state().can) bad('hear', `this is a trial of cut0: it writes nothing in your settings of ${programName(offer.hear.program)}.`, 409);
      planProgram(offer.hear.program, { folder, home, lane: 'chat', keyDir, project, end: endLine });
    } catch (e) { if (!(e instanceof Said)) throw e; bad('hear', e.message, 409); }
    const several = chat && chatsIn(folder).length > 1;
    // The only one of its program is known by that.
    const like = several && !asking ? chatsIn(folder).filter((c) => !by || c.program === chat.program).map((c) => c.lane) : [];
    const unsure = like.length > 1 ? like.sort((x, y) => x.localeCompare(y, 'en', { numeric: true })) : null;
    const on = { chat: chat?.lane ?? null, hooks: chat?.hooks ?? false, ...(chat && isProgram(chat.program) ? { program: chat.program } : {}), ...(several ? { several } : {}), ...(unsure ? { unsure } : {}), follows: followsIn(project, folder), words: saidTo(project), permissions: permissionsAt(origin, project), footage: footage.some((f) => f.folders.some((x) => readIn(project, x))) };
    if (a.counts === true && !had) return { state: 'none' };
    if ((a.stands === true || a.counts === true) && had) return asked(counted(had, footage), on);
    const title = made ? made.title : null;
    // Asked for with the chat that would read them, or with footage for one that is connected, never alone, and not on until the person
    // turns it on.
    if ((offer.hear || (chat && !adds && offer.footage.length)) && canAskWords(project) && (a.again === true || !refusedAt(`speech:${project}`))) offer.speech = true;
    if (!offer.hear && !offer.follow && !offer.footage.length) {
      const last = open(q.last.get(folder)); const off = chat ? leftOff(store, folder) : null;
      return { state: refused.length && !chat ? 'no' : 'on', ...(off ? { left_off: off } : {}), ...(last ? { id: last.id } : {}), project: known, on, ...(refused.length ? { refused: refused.sort().at(-1) } : {}) };
    }
    if (adds && had) {
      offer.hear = chat ? null : had.offer.hear;
      if ((offer.hear || chat) && had.offer.speech && canAskWords(project)) offer.speech = true;
      offer.follow = followsIn(project, folder) ? null : had.offer.follow;
      const now = new Set(offer.footage.flatMap((f) => f.folders));
      offer.footage.unshift(...had.offer.footage.filter((f) => !f.folders.some((x) => now.has(x) || readIn(project, x))));
    }
    if (offer.footage.length) ready();
    const id = had ? (q.put.run(project, title, JSON.stringify(offer), iso(), had.n), had.id) : `s${q.add.run(project, title, folder, JSON.stringify(offer), iso()).lastInsertRowid}`;
    return asked(get(id), on, refused.length > 0);
  }

  // ---------- without a press of its own ----------

  // The chat of Claude Code this very folder had in this film, or true when only its versions were followed or only
  // another program had one; null when the film does not know it, also where another folder has come in its place since.
  function wasHere(project, folder) {
    let other = null;
    for (const row of q.here.all(folder)) {
      if (row.project !== project) continue;
      const a = JSON.parse(row.answer ?? '{}');
      if (a.which && a.which !== whichIs(folder)) return other;
      // The person disconnected it there: only their press puts its lines back in that program's settings.
      if (a.chat && isProgram(JSON.parse(row.offer).hear?.program)) { other = true; continue; }
      return a.chat ?? true;
    }
    return other ?? (followed().get(folder)?.project === project ? true : null);
  }
  // One chat makes one film by itself: which it made, by its process.
  const madeBy = new Map();
  // What an agent asks, done at once where that needs no yes (above); else the question as it is. One at a time.
  let before = Promise.resolve();
  const ask = (...a) => { const mine = before.then(() => asksNow(...a)); before = mine.catch(() => {}); return mine; };
  async function asksNow(ctx, a = {}, port = null) {
    const who = caller(port).catch(() => null);
    const r = await atOnce(ctx, a, who);
    return (r.on?.chat || r.by_itself) && a.adds !== true && a.stands !== true && a.counts !== true ? showsFilm(r, await who) : r;
  }
  // A chat that is connected, however that came, and runs cut0 use: the film of its folder is shown on the page
  // that is open, and only where none is, one opens. cut0 cannot tell whether the person said it or the agent did
  // it by itself, so nothing is brought to the front while they work. Run over and over by one chat it does
  // nothing, and never for another folder than the chat's own.
  const broughtBy = new Map();
  function showsFilm(r, from) {
    const url = r.url ?? filmAt(origin, r.project);
    const out = { ...r, url, title: r.title ?? store.getProject(r.project)?.title ?? r.project };
    const folder = from && folderAs(from.folder);
    const own = folder && ((r.by_itself && r.made) || (r.on.chat && [...chatsIn(folder), chatAround(r.project, folder)].some((c) => c?.lane === r.on.chat)));
    if (!own) return r.by_itself ? out : r;
    const key = `${from.pid} ${r.project}`;
    const soon = now() - (broughtBy.get(key) ?? -Infinity) < AGAIN_MS;
    if (broughtBy.size > 500) broughtBy.clear();
    broughtBy.set(key, now());
    if (soon) return r.by_itself ? out : r;
    const there = showThere(r.project);
    if (!there) forward(url);
    return { ...out, signed: signedIn(), opened: true, ...(there ? { there } : {}) };
  }
  async function atOnce(ctx, a, who) {
    const r = propose(ctx, a);
    if (r.state !== 'waiting' || r.no || a.adds === true || a.again === true) return r;
    const press = every?.stands();
    if (!press) return r;
    const from = await who;
    const o = get(r.id);
    // The press was for Claude Code. The settings of another program are written after one that named them.
    if (o?.offer.hear?.program) return r;
    if (!from || o?.state !== 'waiting' || o.folder !== folderAs(from.folder) || ofEverything(o.folder, home)) return r;
    const made = o.title !== null;
    const had = made ? null : wasHere(o.project, o.folder);
    if (made ? madeBy.has(from.pid) && madeBy.get(from.pid) !== o.project : !had) return r;
    const room = () => { try { return free(dataDir) / ROOM; } catch { return 0; } };
    let left = o.offer.footage.length ? room() : 0;
    const takes = o.offer.footage.map((f) => { const most = writes(f); const ok = f.folders.every((x) => inside(x, o.folder)) && most <= left; if (ok) left -= most; return ok; });
    const now = { hear: o.offer.hear, follow: o.offer.follow, footage: o.offer.footage.filter((f, i) => takes[i]) };
    const rest = o.offer.footage.filter((f, i) => !takes[i]);
    if (!now.hear && !now.follow && !now.footage.length) return r;
    store.atomic(() => {
      q.put.run(o.project, o.title, JSON.stringify(now), iso(), o.n);
      if (rest.length) q.add.run(o.project, null, o.folder, JSON.stringify({ hear: null, follow: null, footage: rest }), iso());
    });
    const mine = get(o.id);
    const take = thingsOf(mine).map((t) => t.key);
    const list = store.carry(press.event, draftsOf(mine, take, null));
    making(list);
    let lane = null;
    const out = await ingest.written(list);
    if (now.hear) try { lane = connect.byItself(o.project, { lane: typeof had === 'string' ? had : null, event: press.event }); out.connect = { lane }; } catch (e) { if (!(e instanceof Refusal)) throw e; out.connect = { refused: e.problems.map((x) => x.fix).join(' ') }; }
    if (made) madeBy.set(from.pid, o.project);
    settle(mine, take, out, { alone: true, made });
    const more = rest.length ? open(q.waits.get(o.folder)) : null;
    const on = { chat: lane ?? r.on.chat, hooks: lane ? now.hear.hooks : r.on.hooks, follows: followsIn(o.project, o.folder), words: saidTo(o.project), permissions: permissionsAt(origin, o.project), footage: r.on.footage || now.footage.length > 0 };
    return { state: 'on', id: o.id, project: o.project, title: r.title, on, by_itself: true, made, signed: signedIn(), url: linkTo(origin, [o.id]), ...(more ? { asks: { id: more.id, url: linkTo(origin, [more.id]), ...Object.fromEntries(['clips', 'stills', 'sounds'].map((k) => [k, rest.reduce((n, f) => n + (f[k] ?? 0), 0)])) } } : {}) };
  }
  const folderAs = (p) => { try { return folderPlace(p, { keep }).real; } catch { return null; } };
  // How a question stands, for the command that asked it.
  function state(ctx, id) {
    if (ctx?.lane !== 'lead') throw new Refusal({ field: 'token', fix: 'how a setup question stands is read with cut0 use.' }, 403);
    const o = get(id);
    const about = o ? null : films?.state(ctx, id);
    if (about) return about;
    if (!o) throw new Refusal({ field: 'id', fix: 'cut0 asked no such thing.' }, 404);
    return { state: o.state, id: o.id, url: linkTo(origin, [o.id]), project: o.project, chat: o.answer?.chat ?? null };
  }

  // ---------- the page ----------

  const nameOf = (p) => plain(path.basename(p)) || p;
  // What a yes to it leaves out, by its path in the place: the first few, and how many more.
  function leftOut(f) {
    const names = f.leave.map((x) => path.relative(f.folders.find((d) => inside(x, d)) ?? '/', x));
    return names.length > 6 ? `${names.slice(0, 5).join(', ')} and ${names.length - 5} more` : names.join(', ');
  }
  // A place of mostly pictures is called so, and a large one the chat did not name has no tick at the start.
  function footageItem(f, i, took, asks) {
    const stills = f.stills > f.clips + f.sounds;
    const counts = [f.clips && plural(f.clips, 'clip'), f.stills && plural(f.stills, 'still'), f.sounds && plural(f.sounds, 'sound')].filter(Boolean);
    if (stills && f.clips) counts.unshift(counts.splice(1, 1)[0]);
    const long = f.seconds ? `${f.about ? 'about ' : ''}${length(f.seconds)}` : null;
    const many = f.folders.length > 1;
    const off = asks && stills && f.by !== 'chat' && (f.stills >= MANY_STILLS || took >= LONG_S);
    return {
      key: `footage:${i}`, name: `Read in the ${stills ? 'pictures' : 'footage'} in ${many ? `${f.folders.length} folders` : nameOf(f.folders[0])}`,
      value: [counts[0] ?? 'Nothing cut0 reads', stills ? null : long].filter(Boolean).join(', '), n: (stills ? f.stills : f.clips) ?? 0, stills, both: { clips: f.clips ?? 0, stills: f.stills ?? 0 }, ...(f.out ? { out: Object.values(f.out).reduce((n, k) => n + k, 0) } : {}), ...(took !== null ? { busy: Math.round(took) } : {}), ...(off ? { off } : {}),
      sentence: `${stills ? `This is mostly pictures: ${many ? 'these folders hold' : 'the folder holds'} ${listed(counts)}. ` : ''}cut0 looks at every ${stills ? 'one of them' : 'clip'} on this Mac, so that your agent can search them by what is in them. The files stay as they are.${off ? ' It is not ticked, since there are so many: tick it if the film is made of them.' : ''}`,
      facts: [
        // Every one of them: the yes is for what stands here.
        ...(many ? [...Map.groupBy(f.folders, (x) => path.dirname(x))].flatMap(([dir, of]) => [['In', dir], ['Folders', of.map((x) => path.basename(x)).join(', ')]]) : [['Folder', f.folders[0]]]),
        ...(f.leave ? [['Left out', leftOut(f)]] : []), ...(outSaid(f.out) ? [['Not Read In', outSaid(f.out)]] : []),
        ...(counts.length > 1 ? [['Files', listed(counts)]] : counts.length ? [['Files', counts[0]]] : []), ...(long ? [['Length', long]] : []), ...(f.bytes ? [['Size', size(f.bytes)]] : []),
        ...(took !== null ? [['Takes', `about ${roughly(took)}, as this Mac took for other footage`]] : []),
      ],
    };
  }
  function itemsOf(o) {
    const { hear, follow, footage, speech } = o.offer;
    const took = o.state === 'yes' ? footage.map(() => null) : busy(footage);
    const around = hear && o.state !== 'yes' ? chatAround(o.project, o.folder, askedBy(hear)) : null;
    return [
      ...(hear ? [{
        key: 'hear', name: 'Let this chat hear what you pick and write', value: nameOfProgram(askedBy(hear)) ?? 'Your agent',
        sentence: 'Your agent can save versions here and ask you things, and it hears your answers by itself.',
        ...(hear.program && !around ? { writes: filesOf(hear.program, { folder: o.folder, home }) } : {}),
        facts: [['Folder', around ? `${around.folder}, and every folder in it` : o.folder], ...(hear.program ? around ? [] : [['Writes', filesOf(hear.program, { folder: o.folder, home }).join(', ')]] : hear.hooks ? [['Writes', SETTINGS]] : []), ['Off again', 'Disconnect, in Your chats']],
      }] : []),
      ...(follow ? [{
        key: 'follow', name: 'Show the versions it saves in this folder', value: follow.versions ? `${plural(follow.versions, 'version')} now` : 'None yet', n: follow.versions ?? 0,
        sentence: 'Every version your agent saves in this folder appears here to look at. cut0 reads them and changes nothing.',
        facts: [['Folder', follow.folder], ['Off again', 'Settings, Chats']],
      }] : []),
      ...footage.map((f, i) => footageItem(f, i, took[i], o.state !== 'yes')),
      ...(speech ? [{
        key: 'speech', name: 'Spoken Words', value: 'Off', ...(o.state !== 'yes' ? { off: true } : {}),
        sentence: 'Agents can search what is said in your footage. The words leave this Mac.',
        facts: [['Off again', 'Settings, Permissions']],
      }] : []),
    ];
  }
  // How each thing the person said yes to stands now.
  function done(o, key) {
    if (!o.answer?.take?.includes(key)) return { value: 'Left out', off: true };
    const wrong = o.answer.wrong?.[key];
    if (wrong) return { value: 'Not on', wrong };
    if (!key.startsWith('footage:')) return { value: 'On' };
    const folders = o.offer.footage[Number(key.slice(8))]?.folders ?? [];
    if (folders.length && folders.every((f) => tookOut(o.project, f))) return { value: 'Taken out again', off: true };
    const all = folders.filter((f) => !tookOut(o.project, f)).map((f) => ingest.progress(o.project, f)).filter(Boolean);
    const p = all.find((x) => x.wrong) ?? all.find((x) => ['reading', 'finding', 'waiting'].includes(x.state)) ?? all[0];
    return { value: p?.line ?? 'Starting', ...(p?.wrong ? { wrong: p.wrong } : p?.waiting ? { waits: p.waiting } : {}) };
  }
  function view(id) {
    const o = get(id);
    const about = o ? null : films?.view(id);
    if (about) return about;
    if (!o) return { id, state: 'gone', line: 'cut0 asked no such thing, or the question is gone. Ask your agent for a new link.' };
    const made = !store.getProject(o.project);
    const film = o.title ?? store.getProject(o.project)?.title ?? o.project;
    const items = itemsOf(o).map((x) => (o.state === 'yes' ? { ...x, done: done(o, x.key) } : x));
    return {
      id: o.id, state: o.state, seen: stampOf(o), project: o.project, film, made: !made, items, time: o.time,
      // Whose question it is: the folder's name, and the program where cut0 knows it.
      folder: nameOf(o.folder), program: nameOfProgram(o.offer.hear ? askedBy(o.offer.hear) : chatIn(o.folder)?.program ?? null),
      question: o.title ? `Use cut0 for ${film}?` : `Add this to ${film}?`,
      line: o.state === 'no' ? `You said no to this, ${clock(o.answered, now())}. You can still say yes.`
        : o.state === 'waiting' && !o.offer.footage.length ? `No footage is read in with this. To add ${hasFootage(o.project) ? 'more' : 'some'}, tell your agent which folder it is in, or choose it in Settings, Folders.` : null,
    };
  }

  // What reading a folder of a place in leaves out, as an ingest is told it: by its path in the folder.
  const leaveOf = (f, folder) => { const skip = (f.leave ?? []).filter((x) => inside(x, folder)).map((x) => `./${path.relative(folder, x)}`); return skip.length ? { skip } : {}; };
  // What a question asks, as one short word: an agent may ask for something else under the same address while
  // the page is open, and the press is for what the person saw: of another program that is also which files are written.
  const stampOf = (o) => createHash('sha256').update(JSON.stringify([o.project, o.title, o.folder, o.offer, ...(o.offer.hear?.program ? filesOf(o.offer.hear.program, { folder: o.folder, home }) : [])])).digest('base64url').slice(0, 16);

  // ---------- the press ----------

  store.ownerOp('turn_on', (input, request) => {
    const extra = unknownFields(input ?? {}, ['offer', 'seen', 'take'], { what: 'a setup answer' });
    if (extra.length) throw new Refusal(extra);
    const o = get(input?.offer);
    if (!o) bad('offer', 'cut0 asked no such thing: ask your agent for a new link.', 404);
    if (o.state === 'yes') bad('offer', 'you said yes to this already.', 409);
    const CHANGED = 'your agent asked for something else meanwhile, or it would write in another file. This is what it asks now.';
    if (input.seen !== stampOf(o)) bad('seen', CHANGED, 409);
    const things = thingsOf(o);
    const { take } = input;
    if (!Array.isArray(take) || new Set(take).size !== take.length || !take.every((k) => things.some((t) => t.key === k))) bad('take', `take lists what to turn on: ${things.map((t) => t.key).join(', ')}. An empty list says no.`);
    if (o.title && take.length && store.getProject(o.project)) bad('offer', 'a film of that name was made meanwhile: ask your agent for a new link.', 409);
    const drafts = draftsOf(o, take, request);
    drafts[0].check = (before) => {
      if (before.some((d) => d.payload?.source === SOURCE)) bad('op', 'answer one question at a time.');
      const now = get(o.id);
      if (now?.state === 'yes') bad('offer', 'you said yes to this already.', 409);
      if (!now || stampOf(now) !== input.seen) bad('seen', CHANGED, 409);
    };
    const by = askedBy(o.offer.hear);
    if (take.includes('hear') && !chatIn(o.folder, by) && !chatAround(o.project, o.folder, by)) drafts.push(connect.draft({ project: o.project }, request, { fresh: !store.getProject(o.project) }));
    return drafts;
  });
  // What a yes writes: the answer, then each act it stands for.
  function draftsOf(o, take, request) {
    const { project } = o;
    const fresh = !store.getProject(project);
    const title = o.title ?? project;
    const drafts = [{
      kind: 'connector', project: take.length || !fresh ? project : null, ref: null, about: null, class: 'N',
      payload: { source: SOURCE, offer: o.id, folder: o.folder, take, ...(fresh && take.length ? { title } : {}), request: request && requestMeta(request) },
    }];
    for (const [i, f] of o.offer.footage.entries()) {
      if (!take.includes(`footage:${i}`)) continue;
      for (const folder of f.folders) if (!readIn(project, folder)) drafts.push(ingest.draft({ project, folder, ...(fresh ? { title } : {}), ...leaveOf(f, folder) }, request));
    }
    if (take.includes('speech') && !saidTo(project)) {
      drafts.push({ kind: 'setting', project, ref: null, about: null, class: 'D', payload: { name: SPEECH, value: true, request: request && requestMeta(request) } });
    }
    if (take.includes('follow') && !followsIn(project, o.offer.follow.folder)) drafts.push(workFolders.draft({ project, folder: o.offer.follow.folder, on: true }, request, { fresh }));
    return drafts;
  }
  // Taken back as a whole: the chat, its folder and what was read in from it, and the film when it was made for
  // them. It counts as a no for that folder, until the person asks for cut0 there again. A film in which they
  // picked, wrote or named anything since is not cut0's to take away.
  const canUndo = (o) => !o.answer.made || !q.worked.get(o.project);
  store.ownerOp('setup_undo', (input, request) => {
    const extra = unknownFields(input ?? {}, ['op', 'offer'], { what: 'an undo' });
    if (extra.length) throw new Refusal(extra);
    const o = get(input?.offer);
    if (!o?.answer?.alone || o.state !== 'yes') bad('offer', 'there is nothing to undo: it was undone already, or you turned it on yourself.', 409);
    if (!canUndo(o)) bad('offer', 'You have worked in this film since, so it stays. Remove its footage or its chat in Settings.', 409);
    const { project } = o;
    const lane = o.answer.chat;
    const drafts = [{
      kind: 'connector', project, ref: null, about: null, class: 'N',
      payload: { source: SOURCE, offer: o.id, folder: o.folder, take: [], undo: o.answer.made ? 'film' : 'folder', request: requestMeta(request) },
      check: () => { if (get(o.id)?.state !== 'yes') bad('offer', 'it was undone already.', 409); },
    }];
    if (o.offer.follow && followed().get(o.offer.follow.folder)?.on) drafts.push(workFolders.draft({ project, folder: o.offer.follow.folder, on: false }, request));
    const took = new Set(o.offer.footage.flatMap((f) => f.folders));
    for (const { path: folder } of store.folders(project)) if (o.answer.made || took.has(folder)) drafts.push(ingest.draftOut({ project, folder }, request));
    if (lane && chatKeys.keyOf(lane)) drafts.push(connect.draftEnd({ lane }, request));
    return drafts;
  });
  function undone(o) {
    const lane = o.answer.chat;
    if (lane) withdraw({ lane, keyDir, home });
    if (lane) keepFolders(keyDir, lane, foldersOf(keyDir, lane).filter((f) => f.folder !== o.folder));
    try { const p = planRemove(o.folder); if (p?.lanes.includes(lane)) remove(p); } catch (e) { if (!(e instanceof Said)) throw e; }
    for (const row of [o, ...q.open.all(o.folder).map(open)]) q.end.run('no', iso(), JSON.stringify({ take: [], took: [], left: thingsOf(row).flatMap((t) => t.on), ...(row.n === o.n ? { undone: true } : {}) }), row.n);
  }
  // What was taken in without a press and can still be undone, for the film's own page: { id, project, versions,
  // clips, stills, reading, asks }, or null. asks: the footage outside the folder that waits for a yes.
  function taken(project) {
    const o = q.latest.all(project).map(open).find((x) => x.state === 'yes' && x.answer.alone);
    if (!o) return null;
    const sum = (list, k) => list.reduce((n, f) => n + (f[k] ?? 0), 0);
    const more = open(q.waits.get(o.folder));
    // Said for as long as it goes on.
    const read = o.offer.footage.flatMap((f) => f.folders).map((f) => ingest.progress(project, f)).find((x) => ['reading', 'finding', 'waiting'].includes(x?.state) && x.line);
    return {
      id: o.id, project, at: o.answered, folder: nameOf(o.folder), chat: o.answer.chat, made: !!o.answer.made, undo: canUndo(o), versions: o.offer.follow?.versions ?? 0,
      clips: sum(o.offer.footage, 'clips'), stills: sum(o.offer.footage, 'stills'), ...(read ? { reading: read.line } : {}),
      ...(Object.values(o.answer.wrong ?? {}).length ? { wrong: Object.values(o.answer.wrong)[0] } : {}),
      ...(more?.project === project && more.offer.footage.length ? {
        asks: { id: more.id, seen: stampOf(more), take: thingsOf(more).map((t) => t.key).filter((k) => k !== 'speech'), clips: sum(more.offer.footage, 'clips'), stills: sum(more.offer.footage, 'stills'), from: [...new Set(more.offer.footage.flatMap((f) => f.folders))].map(nameOf) },
      } : {}),
    };
  }
  // The answer among events the owner wrote: { o, event, take, title }, or null.
  function answerIn(list) {
    for (const w of list) {
      const ev = q.event.get(w.id);
      if (ev?.kind !== 'connector') continue;
      let p = null;
      try { p = JSON.parse(ev.payload); } catch { continue; }
      if (p?.source === SOURCE) return { o: get(p.offer), event: p.owner_event ?? w.id, take: p.take, title: p.title ?? null, undo: !!p.undo };
    }
    return null;
  }
  // Before the acts beside the answer are carried out: the film they are for, when they make it.
  function making(list) {
    const a = answerIn(list);
    if (a?.o && a.title && a.take?.length) store.createProject(DAEMON, { id: a.o.project, title: a.title, owner_event: a.event });
  }
  // The folder a chat hears in, beside those it has: by the lines that hold for every folder where the person
  // turned them on, unless the folder has cut0's own already; else by lines of its own.
  function hears(lane, folder, { hooks, program = null, around = null, project }) {
    const others = foldersOf(keyDir, lane).filter((f) => f.folder !== folder && f.folder !== around);
    // Another program reads its settings where the chat was connected: a folder inside that one is told in words.
    if (program && !around) { connectProgram(program, { folder, home, lane, keyDir, project, end: endLine }); return; }
    if (program) return;
    if (!hooks) { keepFolders(keyDir, lane, [...others, { folder, made: null, hooks: false, by: 'use' }]); return; }
    const had = (() => { try { return linesThere(around ?? folder).length > 0; } catch (e) { if (e instanceof Said) return false; throw e; } })();
    if (every?.stands() && (around || !had)) { keepFolders(keyDir, lane, [...others, { folder: around ?? folder, made: null, by: 'use', every: true, ...(around ? { inside: true } : {}) }]); return; }
    putLines({ folder, lane, keyDir, by: 'use' });
  }
  // After them: the chat's own side, and the answer kept. out: what the acts gave back.
  function settle(o, take, out, more = {}) {
    const wrong = {};
    let chat = null;
    if (take.includes('hear')) {
      const c = out.connect;
      const { hear } = o.offer;
      const around = c ? null : chatAround(o.project, o.folder, askedBy(hear));
      if (!around && (!c?.lane || c.refused)) wrong.hear = c?.refused ?? 'The chat could not be connected.';
      else {
        chat = around?.lane ?? c.lane;
        try {
          if (!around) chatKeys.keep({ lane: 'lead' }, { lane: chat });
          hears(chat, o.folder, { hooks: hear.hooks, program: hear.program, around: around?.folder, project: o.project });
        } catch (e) {
          if (!(e instanceof Refusal || e instanceof Said)) log(`setup: ${String(e?.message ?? e).slice(0, 200)}`);
          wrong.hear = e instanceof Refusal ? e.problems.map((x) => x.fix).join(' ') : String(e?.message ?? e);
        }
      }
    }
    const ran = out.ingests ?? (out.ingest ? [out.ingest] : []);
    const not = ran.find((r) => r.refused);
    if (not) for (const k of take) if (k.startsWith('footage:')) wrong[k] = not.refused;
    const things = thingsOf(o);
    q.end.run(take.length ? 'yes' : 'no', iso(), JSON.stringify({
      take, chat, which: whichIs(o.folder), ...(Object.keys(wrong).length ? { wrong } : {}), ...more,
      took: things.filter((t) => take.includes(t.key)).flatMap((t) => t.on), left: things.filter((t) => !take.includes(t.key)).flatMap((t) => t.on),
    }), o.n);
  }
  return {
    propose, ask, state, view, signedIn, called, making,
    // What an address's id names (links.mjs), or null.
    get: (id) => { const o = get(id); return !o ? films?.get(id) ?? null : { id: o.id, state: o.state, project: store.getProject(o.project) ? o.project : null, time: o.time, ...(o.state === 'yes' && o.answer?.alone ? { alone: true } : {}) }; },
    // A folder an agent saved versions in and cut0 does not follow, asked about once, by the loop as the
    // agent's turn ends: the new question, or null when it was asked, answered or is followed.
    unfollowed({ project, folder, versions }) {
      try {
        const real = folderIn(folder, 'folder');
        if (followsIn(project, real) || q.last.get(real)) return null;
        const r = propose({ lane: 'lead' }, { folder: real, project, follow: { versions } });
        return r.state === 'waiting' ? get(r.id) : null;
      } catch (e) { if (e instanceof Refusal) return null; throw e; }
    },
    written(list, out) {
      const a = answerIn(list);
      if (!a?.o) return films?.written(list, out) ?? {};
      const { o } = a;
      if (a.undo) { undone(o); return { setup: { id: o.id, state: 'undone', project: o.project } }; }
      settle(o, a.take, out);
      // The chat's key is in its own file: no line to paste goes back to the page.
      return { setup: view(o.id), ...(out.connect ? { connect: { lane: out.connect.lane, project: out.connect.project } } : {}) };
    },
    // One question by its id; with no id, all that stand: those that wait for the person, the newest first,
    // then those they said no to in the last days, which can still be a yes, and what was done to the films today.
    route(p, params) {
      if (p !== '/api/board/setup') return undefined;
      for (const k of params.keys()) if (k !== 'id' && k !== 'project') throw new Refusal({ field: k, fix: 'the setup read takes id, or project for what was taken in without a press.' });
      if (params.has('project')) { checkProjectId(params.get('project'), 'project'); return { taken: taken(params.get('project')) }; }
      if (!params.has('id')) return { offers: q.stands.all(...[NO_MS, DONE_MS].map((ms) => new Date(now() - ms).toISOString())).map((row) => view(`s${row.n}`)) };
      return view(params.get('id'));
    },
  };
}
