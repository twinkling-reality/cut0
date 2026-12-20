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
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DAEMON, Refusal, checkProjectId, requestMeta, unknownFields } from '../refusal.mjs';
import { folderPlace } from '../ingest/place.mjs';
import { foldersOf, keepFolders, keptKeys } from '../agent-loop/connection.mjs';
import { writeScopeOf } from '../scene-work.mjs';
import { readSwitches } from '../work-folders/settings.mjs';
import { putLines } from '../claude-code/put-lines.mjs';
import { SETTINGS } from '../claude-code/hook-settings.mjs';
import { filmFrom } from '../board/first-facts.js';
import { roughly } from '../board/version-words.js';
import { linkTo } from '../links.mjs';
import { clock, listed, plain, plural } from '../agent-loop/words.mjs';
import { Said } from '../cli-said.mjs';
import { skipIn } from '../ingest/folder.mjs';
import { MOST_SKIPPED } from '../scan-rules.mjs';
import { createBusy } from './busy.mjs';

export const SOURCE = 'setup';
const MOST_FOLDERS = 60;
const MOST_ITEMS = 6;
// How long one that was said no to still stands beside the film's chats.
const NO_MS = 7 * 24 * 3600 * 1000;
// A place of mostly pictures is not ticked from the start when reading it in takes this long, or when it holds
// this many: a shoot leaves hundreds on a card, thousands are an archive or something a program made.
const LONG_S = 3600;
const MANY_STILLS = 1000;
const OFFER = /^s\d{1,12}$/;
const inside = (dir, root) => dir === root || dir.startsWith(root.endsWith(path.sep) ? root : root + path.sep);

const ready = new WeakSet();
function ensure(db) {
  if (ready.has(db)) return;
  db.exec(`
CREATE TABLE IF NOT EXISTS setup_offers (n INTEGER PRIMARY KEY, state TEXT NOT NULL, project TEXT NOT NULL, title TEXT, folder TEXT NOT NULL, offer TEXT NOT NULL, time TEXT NOT NULL, answered TEXT, answer TEXT);
CREATE INDEX IF NOT EXISTS setup_offers_folder ON setup_offers (folder);`);
  ready.add(db);
}

const size = (bytes) => (bytes >= 1e12 ? `${(bytes / 1e12).toFixed(1)} TB` : bytes >= 1e9 ? `${Math.round(bytes / 1e8) / 10} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`);
const length = (s) => (s < 90 ? `${Math.max(1, Math.round(s))} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);

// signedIn(): whether the person has had cut0 open in a browser lately.
export function createOffers({ store, signedIn = () => true, origin, dataDir, keyDir, connect, chatKeys, ingest, workFolders, log = () => {}, now = () => Date.now() }) {
  const { db } = store;
  store.atomic(() => ensure(db));
  const q = {
    add: db.prepare("INSERT INTO setup_offers (state, project, title, folder, offer, time) VALUES ('waiting', ?, ?, ?, ?, ?)"),
    put: db.prepare('UPDATE setup_offers SET project = ?, title = ?, offer = ?, time = ? WHERE n = ?'),
    end: db.prepare('UPDATE setup_offers SET state = ?, answered = ?, answer = ? WHERE n = ?'),
    one: db.prepare('SELECT * FROM setup_offers WHERE n = ?'),
    waits: db.prepare("SELECT * FROM setup_offers WHERE state = 'waiting' AND folder = ? ORDER BY n DESC LIMIT 1"),
    last: db.prepare('SELECT * FROM setup_offers WHERE folder = ? ORDER BY n DESC LIMIT 1'),
    answers: db.prepare("SELECT * FROM setup_offers WHERE state <> 'waiting' ORDER BY answered DESC LIMIT 500"),
    // What stands unanswered, and what was said no to in the last days and not asked again since.
    stands: db.prepare("SELECT * FROM setup_offers o WHERE state = 'waiting' OR (state = 'no' AND answered >= ? AND NOT EXISTS (SELECT 1 FROM setup_offers n WHERE n.folder = o.folder AND n.n > o.n)) ORDER BY state DESC, n DESC LIMIT 12"),
    heard: db.prepare("SELECT offer, answer FROM setup_offers WHERE state = 'yes' AND project = ?"),
    event: db.prepare('SELECT kind, project, payload FROM events WHERE id = ?'),
    clip: db.prepare("SELECT 1 FROM main.asset_paths WHERE project = ? AND (path = ? OR path LIKE ? ESCAPE '\\') LIMIT 1"),
    out: db.prepare('SELECT o.path, e.time FROM main.folders_out o JOIN events e ON e.id = o.event WHERE o.project = ?'),
  };
  const busy = createBusy({ db });
  const keep = [dataDir, keyDir];
  const iso = () => new Date(now()).toISOString();
  const open = (row) => (row ? { ...row, id: `s${row.n}`, offer: JSON.parse(row.offer), answer: row.answer ? JSON.parse(row.answer) : null } : null);
  const get = (id) => (OFFER.test(id ?? '') ? open(q.one.get(Number(id.slice(1)))) : null);
  const followed = () => readSwitches(db, { folders: new Map(), last: 0 }).folders;

  // ---------- what is on already ----------

  // The chat that hears cut0 in a folder: { lane, hooks }, or null.
  function chatIn(folder) {
    for (const { lane } of keptKeys(keyDir)) {
      const f = foldersOf(keyDir, lane).find((x) => x.folder === folder);
      if (f && chatKeys.keyOf(lane)) return { lane, hooks: f.hooks !== false };
    }
    return null;
  }
  // What the person calls the chats of a film: by the program they know it as, where cut0 knows it, the
  // second of one program with a number. { lane: name }, also of one that was disconnected since.
  const PROGRAM = 'Claude Code';
  const numberOf = (lane) => Number(/\d+$/.exec(lane)?.[0] ?? 0);
  function called(project) {
    const lanes = new Set();
    for (const row of q.heard.all(project)) if (JSON.parse(row.offer).hear?.hooks) lanes.add(JSON.parse(row.answer ?? '{}').chat);
    for (const { lane } of keptKeys(keyDir)) if (foldersOf(keyDir, lane).some((f) => f.hooks !== false) && writeScopeOf(store, lane)?.project === project) lanes.add(lane);
    lanes.delete(undefined);
    lanes.delete(null);
    return Object.fromEntries([...lanes].sort((a, b) => numberOf(a) - numberOf(b) || (a < b ? -1 : 1)).map((lane, i) => [lane, i ? `${PROGRAM} ${i + 1}` : PROGRAM]));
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
  ];
  // When the person took a folder out of the film, or the one it is in; null while it is in or never was.
  const tookOut = (project, folder) => (readIn(project, folder) ? null : q.out.all(project).find((x) => inside(folder, x.path))?.time ?? null);
  // When the person said no to a thing, and to nothing of it yes since; null when they did not.
  function refusedAt(name) {
    for (const row of q.answers.all()) {
      const a = JSON.parse(row.answer ?? '{}');
      if (a.took?.includes(name)) return null;
      if (a.left?.includes(name)) return row.answered;
    }
    return null;
  }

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
        ...(f.about === true ? { about: true } : {}),
      };
    });
  }

  // A question that waits, as the command that asked it reads it.
  const asked = (o, on) => ({
    state: 'waiting', id: o.id, folder: o.folder, url: linkTo(origin, [o.id]), project: o.project, title: o.title ?? store.getProject(o.project)?.title ?? o.project, made: o.title !== null,
    on, signed: signedIn(), offers: thingsOf(o).map((t) => t.key), footage: o.offer.footage.length > 0 || hasFootage(o.project), clips: o.offer.footage.reduce((n, f) => n + f.clips, 0),
  });
  // What of the footage an agent found or named is asked for. A film that has footage is not asked about what
  // was only found by looking: a folder an agent works in fills with what it makes.
  function placesOf(footage, project, has) {
    const list = footage.filter((f) => !has || f.by === 'chat' || (f.uses ?? []).some((name) => !hasClip(project, name)))
      .map((f) => ({ ...f, folders: f.folders.filter((x) => !readIn(project, x)) })).filter((f) => f.folders.length);
    // A folder the chat named inside one that was found is in that one.
    return list.filter((f) => !list.some((o) => o !== f && f.folders.every((x) => o.folders.some((d) => x !== d && inside(x, d)))));
  }
  // What cut0 would do in a folder, asked of the person. Only the lead's key asks (cut0 use): what is on
  // already is left out, and so is what they said no to, unless they want to be asked again.
  // adds: footage alone, for a film that may be new (cut0 ingest with nobody at a terminal): it joins what
  // waits for an answer in this folder. stands: the question that waits here as it is, when there is one.
  function propose(ctx, a = {}) {
    if (ctx?.lane !== 'lead') throw new Refusal({ field: 'token', fix: 'a folder is proposed with cut0 use, which the agent runs in it.' }, 403);
    const extra = unknownFields(a, ['folder', 'project', 'title', 'hear', 'follow', 'footage', 'again', 'adds', 'stands'], { what: 'a setup question' });
    if (extra.length) throw new Refusal(extra);
    const adds = a.adds === true;
    const footage = footageIn(a.footage);
    // Footage alone may be added from anywhere: where no film is worked in, the question is kept with it.
    const folder = adds && footage.length ? placeOr(a.folder, footage[0].folders[0]) : folderIn(a.folder, 'folder');
    if (a.project !== undefined) checkProjectId(a.project, 'project');
    const fresh = adds && a.project !== undefined && !store.getProject(a.project);
    if (a.project !== undefined && !fresh) store.needProject(a.project);
    const waits = open(q.waits.get(folder));
    const known = fresh ? null : a.project ?? filmOf(folder, footage.flatMap((f) => f.folders)) ?? null;
    const named = typeof a.title === 'string' && a.title.trim() ? a.title.replace(/\//g, ' ') : null;
    const made = known ? null : fresh ? { id: a.project, title: named ? filmFrom(named).title : (waits?.project === a.project && waits.title) || a.project }
      : filmFrom(named ?? folder, store.listProjects().map((p) => p.id));
    const project = known ?? made.id;
    const chat = chatIn(folder);
    const has = !!known && hasFootage(known);
    // Footage for another film than the question that waits here is a question of its own.
    const had = adds && waits?.project !== project ? null : waits;
    const offer = {
      hear: a.hear && !chat ? { hooks: a.hear.hooks === true } : null,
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
    const on = { chat: chat?.lane ?? null, hooks: chat?.hooks ?? false, follows: followsIn(project, folder), footage: footage.some((f) => f.folders.some((x) => readIn(project, x))) };
    if (a.stands === true && had) return asked(had, on);
    const title = made ? made.title : null;
    if (!offer.hear && !offer.follow && !offer.footage.length) {
      const last = open(q.last.get(folder));
      return { state: refused.length && !chat ? 'no' : 'on', ...(last ? { id: last.id } : {}), project: known, on, ...(refused.length ? { refused: refused.sort().at(-1) } : {}) };
    }
    if (adds && had) {
      offer.hear = chat ? null : had.offer.hear;
      offer.follow = followsIn(project, folder) ? null : had.offer.follow;
      const now = new Set(offer.footage.flatMap((f) => f.folders));
      offer.footage.unshift(...had.offer.footage.filter((f) => !f.folders.some((x) => now.has(x) || readIn(project, x))));
    }
    const id = had ? (q.put.run(project, title, JSON.stringify(offer), iso(), had.n), had.id) : `s${q.add.run(project, title, folder, JSON.stringify(offer), iso()).lastInsertRowid}`;
    return asked(get(id), on);
  }
  // How a question stands, for the command that asked it.
  function state(ctx, id) {
    if (ctx?.lane !== 'lead') throw new Refusal({ field: 'token', fix: 'how a setup question stands is read with cut0 use.' }, 403);
    const o = get(id);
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
      value: [counts[0] ?? 'Nothing cut0 reads', stills ? null : long].filter(Boolean).join(', '), n: (stills ? f.stills : f.clips) ?? 0, stills, ...(took !== null ? { busy: Math.round(took) } : {}), ...(off ? { off } : {}),
      sentence: `${stills ? `This is mostly pictures: ${many ? 'these folders hold' : 'the folder holds'} ${listed(counts)}. ` : ''}cut0 looks at every ${stills ? 'one of them' : 'clip'} on this Mac, so that your agent can search them by what is in them. The files stay as they are.${off ? ' It is not ticked, since there are so many: tick it if the film is made of them.' : ''}`,
      facts: [
        // Every one of them: the yes is for what stands here.
        ...(many ? [...Map.groupBy(f.folders, (x) => path.dirname(x))].flatMap(([dir, of]) => [['In', dir], ['Folders', of.map((x) => path.basename(x)).join(', ')]]) : [['Folder', f.folders[0]]]),
        ...(f.leave ? [['Left out', leftOut(f)]] : []),
        ...(counts.length > 1 ? [['Files', listed(counts)]] : counts.length ? [['Files', counts[0]]] : []), ...(long ? [['Length', long]] : []), ...(f.bytes ? [['Size', size(f.bytes)]] : []),
        ...(took !== null ? [['Takes', `about ${roughly(took)}, as this Mac took for other footage`]] : []),
      ],
    };
  }
  function itemsOf(o) {
    const { hear, follow, footage } = o.offer;
    const took = o.state === 'yes' ? footage.map(() => null) : busy(footage);
    return [
      ...(hear ? [{
        key: 'hear', name: 'Let this chat hear what you pick and write', value: hear.hooks ? 'Claude Code' : 'Your agent',
        sentence: 'Your agent can save versions here and ask you things, and it hears your answers by itself.',
        facts: [['Folder', o.folder], ...(hear.hooks ? [['Writes', SETTINGS]] : []), ['Off again', 'Disconnect, in Your chats']],
      }] : []),
      ...(follow ? [{
        key: 'follow', name: 'Show the versions it saves in this folder', value: follow.versions ? `${plural(follow.versions, 'version')} now` : 'None yet', n: follow.versions ?? 0,
        sentence: 'Every version your agent saves in this folder appears here to look at. cut0 reads them and changes nothing.',
        facts: [['Folder', follow.folder], ['Off again', 'Settings, Chats']],
      }] : []),
      ...footage.map((f, i) => footageItem(f, i, took[i], o.state !== 'yes')),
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
    if (!o) return { id, state: 'gone', line: 'cut0 asked no such thing, or the question is gone. Ask your agent for a new link.' };
    const made = !store.getProject(o.project);
    const film = o.title ?? store.getProject(o.project)?.title ?? o.project;
    const items = itemsOf(o).map((x) => (o.state === 'yes' ? { ...x, done: done(o, x.key) } : x));
    return {
      id: o.id, state: o.state, seen: stampOf(o), project: o.project, film, made: !made, items, time: o.time,
      // Whose question it is: the folder's name, and the program where cut0 knows it.
      folder: nameOf(o.folder), program: (o.offer.hear ?? chatIn(o.folder))?.hooks ? PROGRAM : null,
      question: o.title ? `Use cut0 for ${film}?` : `Add this to ${film}?`,
      line: o.state === 'no' ? `You said no to this, ${clock(o.answered, now())}. You can still say yes.`
        : o.state === 'waiting' && !o.offer.footage.length ? `No footage is read in with this. To add ${hasFootage(o.project) ? 'more' : 'some'}, tell your agent which folder it is in, or choose it in Settings, Footage.` : null,
    };
  }

  // What reading a folder of a place in leaves out, as an ingest is told it: by its path in the folder.
  const leaveOf = (f, folder) => { const skip = (f.leave ?? []).filter((x) => inside(x, folder)).map((x) => `./${path.relative(folder, x)}`); return skip.length ? { skip } : {}; };
  // What a question asks, as one short word: an agent may ask for something else under the same address while
  // the page is open, and the press is for what the person saw.
  const stampOf = (o) => createHash('sha256').update(JSON.stringify([o.project, o.title, o.folder, o.offer])).digest('base64url').slice(0, 16);

  // ---------- the press ----------

  store.ownerOp('turn_on', (input, request) => {
    const extra = unknownFields(input ?? {}, ['offer', 'seen', 'take'], { what: 'a setup answer' });
    if (extra.length) throw new Refusal(extra);
    const o = get(input?.offer);
    if (!o) bad('offer', 'cut0 asked no such thing: ask your agent for a new link.', 404);
    if (o.state === 'yes') bad('offer', 'you said yes to this already.', 409);
    const CHANGED = 'your agent asked for something else meanwhile. This is what it asks now.';
    if (input.seen !== stampOf(o)) bad('seen', CHANGED, 409);
    const things = thingsOf(o);
    const { take } = input;
    if (!Array.isArray(take) || new Set(take).size !== take.length || !take.every((k) => things.some((t) => t.key === k))) bad('take', `take lists what to turn on: ${things.map((t) => t.key).join(', ')}. An empty list says no.`);
    const { project } = o;
    const fresh = !store.getProject(project);
    if (o.title && !fresh && take.length) bad('offer', 'a film of that name was made meanwhile: ask your agent for a new link.', 409);
    const title = o.title ?? project;
    const drafts = [{
      kind: 'connector', project: take.length || !fresh ? project : null, ref: null, about: null, class: 'N',
      payload: { source: SOURCE, offer: o.id, folder: o.folder, take, ...(fresh && take.length ? { title } : {}), request: requestMeta(request) },
      check: (before) => {
        if (before.some((d) => d.payload?.source === SOURCE)) bad('op', 'answer one question at a time.');
        const now = get(o.id);
        if (now?.state === 'yes') bad('offer', 'you said yes to this already.', 409);
        if (!now || stampOf(now) !== input.seen) bad('seen', CHANGED, 409);
      },
    }];
    for (const [i, f] of o.offer.footage.entries()) {
      if (!take.includes(`footage:${i}`)) continue;
      for (const folder of f.folders) if (!readIn(project, folder)) drafts.push(ingest.draft({ project, folder, ...(fresh ? { title } : {}), ...leaveOf(f, folder) }, request));
    }
    if (take.includes('follow') && !followsIn(project, o.offer.follow.folder)) drafts.push(workFolders.draft({ project, folder: o.offer.follow.folder, on: true }, request, { fresh }));
    if (take.includes('hear') && !chatIn(o.folder)) drafts.push(connect.draft({ project }, request, { fresh }));
    return drafts;
  });
  // The answer among events the owner wrote: { o, event, take, title }, or null.
  function answerIn(list) {
    for (const w of list) {
      const ev = q.event.get(w.id);
      if (ev?.kind !== 'connector') continue;
      let p = null;
      try { p = JSON.parse(ev.payload); } catch { continue; }
      if (p?.source === SOURCE) return { o: get(p.offer), event: w.id, take: p.take, title: p.title ?? null };
    }
    return null;
  }
  return {
    propose, state, view, signedIn, called,
    // What an address's id names (links.mjs), or null.
    get: (id) => { const o = get(id); return o && { id: o.id, state: o.state, project: store.getProject(o.project) ? o.project : null, time: o.time }; },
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
    // Before the acts beside the answer are carried out: the film they are for, when they make it.
    making(list) {
      const a = answerIn(list);
      if (a?.o && a.title && a.take.length) store.createProject(DAEMON, { id: a.o.project, title: a.title, owner_event: a.event });
    },
    written(list, out) {
      const a = answerIn(list);
      if (!a?.o) return {};
      const { o, take } = a;
      const wrong = {};
      let chat = null;
      if (take.includes('hear')) {
        const c = out.connect;
        if (!c?.lane || c.refused) wrong.hear = c?.refused ?? 'The chat could not be connected.';
        else {
          chat = c.lane;
          try {
            chatKeys.keep({ lane: 'lead' }, { lane: chat });
            if (o.offer.hear.hooks) putLines({ folder: o.folder, lane: chat, keyDir, by: 'use' });
            else keepFolders(keyDir, chat, [{ folder: o.folder, made: null, hooks: false, by: 'use' }]);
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
        take, chat, ...(Object.keys(wrong).length ? { wrong } : {}),
        took: things.filter((t) => take.includes(t.key)).flatMap((t) => t.on), left: things.filter((t) => !take.includes(t.key)).flatMap((t) => t.on),
      }), o.n);
      // The chat's key is in its own file: no line to paste goes back to the page.
      return { setup: view(o.id), ...(out.connect ? { connect: { lane: out.connect.lane, project: out.connect.project } } : {}) };
    },
    // One question by its id; with no id, all that stand: those that wait for the person, the newest first,
    // then those they said no to in the last days, which can still be a yes.
    route(p, params) {
      if (p !== '/api/board/setup') return undefined;
      for (const k of params.keys()) if (k !== 'id') throw new Refusal({ field: k, fix: 'the setup read takes id only.' });
      if (!params.has('id')) return { offers: q.stands.all(new Date(now() - NO_MS).toISOString()).map((row) => view(`s${row.n}`)) };
      return view(params.get('id'));
    },
  };
}
