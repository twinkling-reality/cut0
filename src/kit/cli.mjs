// CLI handler for `cut0 kit <begin|init|clips|footage|look|stories|taste|song|lay|voices|preview|send|try|next|export|inspect|helpers>`.
import { sayNumber } from '../clip-numbers.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { withQos } from '../media.mjs';
import { openStore } from '../store.mjs';
import { initFilmKit } from './init.mjs';
import { buildKitPreview, inspectFilmKit } from './preview.mjs';
import { REPLIES_ARE } from './replies.mjs';
import { tryPart } from './try.mjs';
import { layNext } from './next.mjs';
import { SET_UPS_ARE } from '../set-ups.mjs';
import { USED_IS } from '../work-folders/used-list.mjs';
import { askedOutInFiles } from '../asks-out.mjs';
import { keptOutIn, neverOf, saidOfClip } from '../keep-out.mjs';
import { buildKitExport } from './export.mjs';
import { APP, cutLine, filmAt, linkTo, withPlaces } from '../links.mjs';
import { appHere } from '../app-here.mjs';
import { problemsAt } from '../problems.mjs';
import { columnsUsage } from './columns.mjs';
import { filesIn } from './files-in.mjs';
import { filmHere, insideOne, madeInside, whichFilm } from './film-here.mjs';
import { realFolder } from '../ingest/place.mjs';
import { foldersOfFilm, goThrough, littleLine, roomLines, roomNow } from '../room.mjs';
import { memoryShort } from './pace.mjs';
import { kitUsage } from './usage.mjs';
import {
  voiceClean,
  stabilizeClip,
  smartVerticalCrop,
  buildContactSheet,
  buildCropSheet,
  buildCreditsPhotoTable,
} from './helpers.mjs';
import { muchOf } from './voice-clean.mjs';

// cut0's records of the film, to read what the owner keeps: from the folder named, else, for a cut (`usual`), from the usual one
// where it has this film. Read only: the cut0 that runs is the one program that writes there. Where neither the command nor the
// folder's own cut0.project.json says which film it is, cut0 knows it from the folder (film-here.mjs); films: those it could be.
function openOptionalStore(a, dir, usual) {
  const none = { store: null, project: null, unread: null, films: [], close: () => {} };
  let project = typeof a.project === 'string' ? a.project : null;
  try { project ??= JSON.parse(fs.readFileSync(path.join(path.resolve(dir), 'cut0.project.json'), 'utf8')).project ?? null; } catch { /* no such file here */ }
  if (typeof project !== 'string' || !project) project = null;
  const file = path.join(path.resolve(a.data ?? usual ?? ''), 'cut0.db');
  if (!(a.data || usual) || !fs.existsSync(file)) {
    if (a.data) throw new Said(project ? `cut0 has no records in ${path.dirname(file)}.` : whichFilm([]));
    return { ...none, unread: project };
  }
  let store = null; let films = [];
  try {
    store = openStore(file, { readOnly: true });
    if (!project) ({ project, films } = filmHere(store, dir));
    if (project && store.listProjects().some((p) => p.id === project)) return { store, project, films: [project], close: () => store.close() };
    if (a.data) throw new Said(project ? `cut0 has no film ${project} in ${path.dirname(file)}.` : whichFilm(films));
  } catch (e) {
    if (e instanceof Said) { store?.close(); throw e; }
    // Made by another version of cut0, or being made.
    if (project) console.error(`cut0's records could not be read (${String(e.message).split('\n')[0]}), so the shots the owner keeps were not looked for.`);
  }
  store?.close();
  return { ...none, unread: project, films };
}

// The same for `cut0 kit begin`, which waits until there is one: records, cut0's own where the film of the folder is not known yet.
function filmFor(a, dir, usual) {
  const file = path.join(path.resolve(a.data ?? usual ?? ''), 'cut0.db'); const none = { store: null, records: null, films: [], close: () => {} };
  if (!(a.data || usual) || !fs.existsSync(file)) return none;
  const records = openStore(file, { readOnly: true }); const close = () => records.close();
  try {
    const { project, films } = typeof a.project === 'string' ? { project: a.project, films: [a.project] } : filmHere(records, dir);
    if (project && records.listProjects().some((p) => p.id === project)) return { store: records, project, films, close };
    if (typeof a.project === 'string') throw new Said(`cut0 has no film ${a.project} in ${path.dirname(file)}.`);
    return { store: null, records, films, close };
  } catch (e) { close(); throw e; }
}

// The same for a look at any video file, which needs no film: cut0's records all the same, for what they say of the file.
function recordsFor(a, dir, usual) {
  try { const one = openOptionalStore(a, dir, usual); if (one.store) return one; } catch (e) { if (!(e instanceof Said) || typeof a.project === 'string') throw e; }
  const { store, records, project = null, films, close } = filmFor(a, dir, usual); return { store: records, project: store ? project : null, unread: null, films, close };
}

// The clips and songs of a film whose files lie in this folder, by name: an agent that works in it has the names in front
// of it, and the reads give ids alone.
function clipsIn(store, project, dir) {
  const { root, files, reading } = filesIn(store, project, dir);
  // One that is held back whole is told to nobody, and one that is never to be used in this film is not in the list (keep-out.mjs).
  const open = files.filter((x) => store.heldOf(x.asset.id) !== true).map((x) => x.clip); const never = neverOf(store, project); const shut = keptOutIn(store, project, open, { how: `cut0 kit keep-out ${dir}` });
  const clips = open.filter((c) => never.get(c.media) !== true).map((c) => { const k = saidOfClip(store, project, c.media); return k ? { ...c, keep_out: k.line } : c; }); const marked = clips.some((c) => c.keep_out);
  const rows = [['file', 'media', 'type', 'seconds', 'fps', 'size', 'number', ...(marked ? ['keep out'] : [])], ...clips.map((c) => [c.file, c.media, c.type, c.seconds ?? '', c.fps ?? '', c.size ?? '', c.number ? sayNumber(c.number) : '', ...(marked ? [c.keep_out ?? ''] : [])])];
  // Asked right after the folder was given: what is not there yet is no answer to what is in it.
  const more = clips.length ? 'cut0 is still reading the folder, so more may come. Ask again in a few seconds.' : 'cut0 is still reading the folder, and has none of its clips yet. Ask again in a few seconds.';
  // Said first, before any of them is used: a clip in which somebody asks that it stays out.
  const asks = askedOutInFiles(store, project, clips);
  return {
    project, ...(shut.line ? { keep_out: shut } : {}), ...(asks.found.length ? { asks_to_stay_out: asks.found } : {}), clips, ...(reading ? { reading } : {}),
    line: [shut.line, asks.line, ...(clips.length ? rows.map((r) => r.join('\t')) : reading ? [] : [`None of the clips of ${project} lies in ${root}.`]), reading ? more : null].filter(Boolean).join('\n'),
  };
}

// What the agent replies to the comments, or what the cut sets up, as its file has it (checked in replies.mjs and preview.mjs).
function listIn(file, are, nothing = 'Nothing was sent.') {
  let text;
  try { text = fs.readFileSync(path.resolve(file), 'utf8'); } catch { throw new Said(`${file} is not there, or cannot be read. ${nothing}`); }
  try { return JSON.parse(text); } catch { throw new Said(`${file} is not JSON. ${are} ${nothing}`); }
}

// A cut that was sent, with the line that opens it.
function readyToWatch(out, origin, project) {
  // Before it, what the shape of the cut is and what nobody said of it, for the agent.
  const told = [out.line, ...(out.sent?.shape ?? []), out.sent?.asks].filter(Boolean);
  if (!origin || !out.sent?.in_cut0) return { ...out, line: told.join('\n') };
  const problems = problemsAt(project, out.name);
  const line = [...told, `Everything that is wrong with it, in one list: ${problems}`].join('\n');
  const for_person = cutLine(origin, project, out.name);
  return { ...out, problems, for_person, line: `${line}\nEnd your answer to the person with this line, in the language you speak with them. The address opens on this Mac.\n${for_person}` };
}

// What was said to happen in each part of a cut that was sent, kept by cut0 for the person to read.
async function kept(out, at, project) {
  if (!out.happens || !project) return out;
  const { sayHappens } = await import('./happens.mjs'); const not = await sayHappens(at, project, out.happens);
  return not ? { ...out, line: `${out.line}\n${not}` } : out;
}

// How the cut that was made looks: pages of stills of its shots, for whoever made it to look at before anybody else does.
// A cut is not less made where they cannot be. MOST_CHANGED: as many as are on one page with three stills each.
const MOST_CHANGED = 36;
async function seen(dir, out, { store, project }) {
  try {
    const { pagesOfCut } = await import('./cut-shots.mjs'); const { listed, sheetFolder } = await import('./footage.mjs'); const root = path.resolve(dir);
    const of = { name: out.name, movie: out.preview.path, parts: out.parts, seconds: out.duration_s, folder: store ? sheetFolder(store, path.join(root, 'frames')) : path.join(root, 'frames'), store, project, until: Date.now() + 25000 };
    // After a change of some of its shots: those first, by themselves.
    const some = out.changed?.length && out.changed.length < out.shots.length && out.changed.length <= MOST_CHANGED ? await pagesOfCut(root, { ...of, only: out.changed }) : null;
    const made = await pagesOfCut(root, of); const files = made?.pages.map((p) => p.file) ?? []; const own = some?.pages[0]?.file ?? null; const held = made?.held ?? []; const names = held.map((s) => (held.some((x) => x !== s && x.row === s.row) ? `${s.part} ${s.row}` : s.row));
    if (held.length) out = { ...out, held, line: `${out.line}\n${listed(names)} show${held.length === 1 ? 's' : ''} what the person keeps to themselves by now, and that is on no page: lay something else there.` }; if (!files.length && !own) return out;
    const all = files.length ? `two stills of each shot with their time in the film: ${files.length === 1 ? files[0] : `${files[0]} to ${path.basename(files.at(-1))}`}` : null; const n = out.changed?.length;
    return { ...out, pages: made?.pages ?? [], ...(own ? { pages_changed: some.pages } : {}), line: `${out.line}\n${own ? `How ${n === 1 ? 'the shot that was laid anew looks' : `${n} shots that were laid anew look`}, the first, the middle and the last picture${n === 1 ? '' : ' of each'}: ${own}. Look at it before you say it is ready.${all ? ` All of the cut, ${all}.` : ''}` : `How it looks, ${all}. Look at it before you say it is ready.`}` };
  } catch (e) { return { ...out, line: `${out.line}\nNo page of pictures came of it: ${String(e?.message ?? e).split('\n')[0]}` }; }
}

// The id cut0 gives a version once it has read its file, which it does within seconds where it is running and looks in
// the folder; null where it does not. The folder cut0 follows may be one above that of the film.
async function versionInCut0(store, project, file, { waitMs = 12000 } = {}) {
  const real = realFolder(file);
  const q = store.db.prepare("SELECT value FROM observations WHERE project = ? AND name = 'work_folder.version' AND json_extract(value, '$.folder') || '/' || json_extract(value, '$.file') = ? ORDER BY event DESC LIMIT 1");
  for (const end = Date.now() + waitMs; ;) {
    const v = q.get(project, real);
    const id = v ? JSON.parse(v.value).branch : null;
    if (id || Date.now() > end || !store.db.prepare("SELECT 1 FROM observations WHERE project = ? AND name = 'work_folder.version' LIMIT 1").get(project)) return id ?? null;
    await new Promise((go) => setTimeout(go, 300));
  }
}

function emit(a, told) {
  // While there is little room on this Mac every answer says so: the next command may be the one that fills it.
  const low = a.records && littleOn(a.records); const given = low ? { ...told, little_room: low, ...(told.line ? { line: `${told.line}\n\n${low}` } : {}) } : told;
  const out = a.made_in ? { ...given, made_in: a.made_in, ...(given.line ? { line: `In ${a.made_in}, where the film of this folder is made.\n${given.line}` } : {}) } : given;
  console.log(withPlaces(a.json ? JSON.stringify(out, null, 2) : out.line ?? JSON.stringify(out, null, 2), a.opens, a.film ?? out.project));
}
const littleOn = (dir) => { try { const r = roomNow(dir); return r.little ? littleLine(r) : null; } catch { return null; } };
// What cut0's records say, for a question that a command can do without: null where they are not there, or not to be read now.
function fromRecords(a, usual, ask) {
  const file = path.join(path.resolve(a.data ?? usual ?? ''), 'cut0.db'); if (!(a.data || usual) || !fs.existsSync(file)) return null;
  let store = null; try { store = openStore(file, { readOnly: true }); return ask(store); } catch { return null; } finally { store?.close(); }
}
// The commands that go by the lists of the film.
const BY_ITS_LISTS = ['song', 'lay', 'voices', 'preview', 'send', 'try', 'audition', 'next', 'inspect', 'export', 'used', 'shown'];

// What went wrong, in one line and with no trace of the program. Somebody waits for every one of these commands, so what
// they make is made on all cores that are free, behind the apps in front (withQos, media.mjs).
export async function runKitCli(a, rest, opts = {}) {
  try { return await withQos('nice', () => runKit(a, rest, opts)); } catch (e) {
    if (e instanceof Said || e instanceof TypeError || e instanceof ReferenceError) throw e;
    throw new Said([e.message, String(e.stderr ?? '').trim()].filter(Boolean).join('\n'));
  }
}

// port: where cut0 answers on this Mac, for the address of a cut that was sent.
async function runKit(a, rest, { usualData = null, port = null, keyDir = null, recounts = null } = {}) {
  const sub = rest[0];
  const args = rest.slice(1);
  // Where what the person is given to open opens: the Mac app, where it is there.
  a.records = sub !== 'room' && (a.data ?? usualData) ? path.resolve(a.data ?? usualData) : null;
  const origin = a.opens = port ? (appHere({ dataDir: a.data ?? usualData, port }) ? APP : `http://localhost:${port}`) : null;
  if (!sub || sub === 'help' || a.help !== undefined) {
    const asked = sub === 'help' || a.help !== undefined;
    (asked ? console.log : console.error)(kitUsage(sub === 'help' ? args[0] : sub));
    return asked ? 0 : 2;
  }

  if (sub === 'init') {
    const dir = args[0];
    if (!dir) {
      console.error('Say where: cut0 kit init <dir> [--fps 24000/1001] [--parts Opening,Middle,Ending]');
      return 2;
    }
    const out = initFilmKit(dir, {
      title: typeof a.title === 'string' ? a.title : null,
      project: typeof a.project === 'string' ? a.project : null,
      fps: typeof a.fps === 'string' ? a.fps : '24000/1001',
      parts: typeof a.parts === 'string' ? a.parts.split(',') : undefined,
      partsDir: typeof a['parts-dir'] === 'string' ? a['parts-dir'] : undefined,
      width: a.width !== undefined ? Number(a.width) : undefined,
      height: a.height !== undefined ? Number(a.height) : undefined,
      loudness: a.loud !== undefined ? Number(a.loud) : undefined,
      force: a.force === true,
    });
    // Inside the folder cut0 has for the film: said, as its records can tell, where they are there.
    const inner = fromRecords(a, usualData, (s) => insideOne(s, dir));
    emit(a, a.json ? { ...out, ...(inner ? { inside: inner } : {}) } : { ...out, line: `${inner ? `${inner}\n` : ''}${out.line}\n${columnsUsage()}` });
    return 0;
  }
  if (sub === 'columns') { console.log(columnsUsage()); return 0; }
  // What they keep for all their films is of no one film: from cut0's records, whatever folder this is typed in.
  if (sub === 'taste') {
    const { lovedOnMac } = await import('../loved.mjs'); let wrong = null;
    const out = fromRecords(a, usualData, (s) => { try { return lovedOnMac(s, args[0] ?? null); } catch (e) { wrong = e; return null; } });
    if (!out) throw new Said(wrong?.problems?.[0]?.fix ?? 'cut0 has no records here, so it keeps nothing for all films yet.');
    emit(a, out); return 0;
  }
  if (sub === 'begin') {
    const { beginIn, MOST_WAIT_MS } = await import('./begin.mjs'); const dir = args[0] ?? '.'; let message = null;
    if (a.asked !== undefined) { if (typeof a.asked !== 'string') throw new Said('Say where their message is: --asked asked.txt, or --asked - for what is typed into it.'); try { message = fs.readFileSync(a.asked === '-' ? 0 : path.resolve(a.asked), 'utf8'); } catch { throw new Said(`${a.asked} is not there, or cannot be read. Nothing was kept.`); } }
    if (a.day === true) throw new Said('Say which day: --day 2026-07-04.');
    const out = await beginIn(dir, { recounts, short: () => memoryShort(keyDir), open: () => filmFor(a, dir, usualData), keyDir, origin, message, day: typeof a.day === 'string' ? a.day : null, ...(a.wait === true ? { waitMs: MOST_WAIT_MS } : {}) });
    if (out.which) throw new Said(whichFilm(out.which));
    emit(a, out); return 0;
  }

  // Its lists follow the folder, which may be left out as for every other command.
  if (['watched', 'keep-out', 'places'].includes(sub) && args[0] && fs.statSync(path.resolve(args[0]), { throwIfNoEntry: false })?.isFile()) args.unshift('.');
  // They stand in the folder that is on, and the film is made in one inside it.
  const inside = BY_ITS_LISTS.includes(sub) ? fromRecords(a, usualData, (s) => madeInside(s, args[0] ?? '.', typeof a.project === 'string' ? a.project : null)) : null;
  if (inside) { a.made_in = path.relative(realFolder(args[0] ?? '.'), inside); args[0] = inside; }
  const loose = sub === 'look' && a.file !== undefined && !a.clip.length;
  const { store, project, unread, films, close } = loose ? recordsFor(a, args[0] ?? '.', usualData) : openOptionalStore(a, sub === 'helpers' ? '.' : args[0] ?? '.', ['clips', 'footage', 'look', 'watched', 'keep-out', 'places', 'compare', 'stories', 'song', 'lay', 'voices', 'preview', 'send', 'try', 'audition', 'next', 'inspect', 'used', 'room'].includes(sub) ? usualData : null);
  a.film = project;
  if (a.instead === true && unread) throw new Said(`cut0's records of ${unread} were not read, so whether they have watched the cut you sent is not known. Nothing was made. Give this cut a name of its own, without --instead.`);
  try {
    if (sub === 'clips') {
      if (!store) throw new Said(whichFilm(films, 'cut0 kit clips --project <id>'));
      emit(a, clipsIn(store, project, args[0] ?? '.'));
      return 0;
    }

    if (sub === 'footage') {
      if (!store) throw new Said(whichFilm(films, 'cut0 kit footage . --project <id>'));
      const { footageIn } = await import('./footage.mjs');
      if (a.happening === true || a.happening === '') throw new Said('Say which: --happening hp0123456789.');
      if (a.sheets === true || a.sheets === '') throw new Said('Say where the picture sheets go: --sheets frames.');
      emit(a, await footageIn(store, project, args[0] ?? '.', { day: a.day ?? null, happening: typeof a.happening === 'string' ? a.happening : null, sheets: a.sheets ?? null, ...(a.limit === undefined ? {} : { limit: Number(a.limit) }) }));
      return 0;
    }

    // What takes the room on this Mac, of the film of this folder: read as it is now.
    if (sub === 'room') {
      const own = path.resolve(args[0] ?? '.'); if (!fs.statSync(own, { throwIfNoEntry: false })?.isDirectory()) throw new Said(`There is no folder ${own}.`);
      const records = a.data ?? usualData; const now = roomNow(records && fs.existsSync(records) ? records : own);
      const film = goThrough((store && foldersOfFilm(store, project)) ?? { roots: [fs.realpathSync(own)] });
      emit(a, { ...(project ? { project } : {}), ...now, ...film, line: roomLines(now, film) }); return 0;
    }

    if (sub === 'look') {
      if (!store && !loose) throw new Said(whichFilm(films, 'cut0 kit look . --project <id>'));
      const text = (k) => { if (a[k] === true || a[k] === '') throw new Said(`--${k} needs something after it. cut0 kit look --help says what.`); return a[k] ?? null; }; let form = null; const file = text('write');
      if (a.clip.length || a.file !== undefined) { const { closeIn } = await import('./close.mjs'); emit(a, await closeIn(store, project, args[0] ?? '.', { clips: a.clip.map(String), file: text('file'), from: text('from'), to: text('to'), stills: a.stills === undefined ? null : Number(a.stills), lift: a.lift === true })); return 0; }
      const [{ lookIn }, { own }] = await Promise.all([import('./look.mjs'), import('./begin.mjs')]);
      if (file) { try { form = fs.readFileSync(file === '-' ? 0 : path.resolve(file), 'utf8'); } catch { throw new Said(`${file} is not there, or cannot be read. Nothing was written.`); } }
      emit(a, await lookIn(store, project, args[0] ?? '.', { keyDir, form, from: text('from'), to: text('to'), again: text('happening')?.split(/[\s,]+/).filter(Boolean) ?? null, ...(a.shares === undefined ? {} : { shares: Number(a.shares) }), ...(a.pages === undefined ? {} : { pages: Number(a.pages) }), cut0: keyDir ? own(keyDir) : 'cut0' }));
      return 0;
    }

    if (sub === 'watched') {
      if (!store) throw new Said(whichFilm(films, 'cut0 kit watched . <list> --project <id>')); if (a.how === true || a.how === '') throw new Said('Say how they were watched: --how "stills, 4 a second, no sound".');
      const { watchedIn } = await import('./watched.mjs'); emit(a, await watchedIn(store, project, args[0] ?? '.', { lists: args.slice(1), how: a.how ?? null, keyDir })); return 0;
    }

    if (sub === 'keep-out') {
      if (!store) throw new Said(whichFilm(films, 'cut0 kit keep-out . <list> --project <id>')); const { keepOutIn } = await import('./keep-out.mjs'); emit(a, await keepOutIn(store, project, args[0] ?? '.', { lists: args.slice(1), keyDir })); return 0;
    }

    if (sub === 'places') {
      if (!store) throw new Said(whichFilm(films, 'cut0 kit places . <list> --project <id>')); const { placesIn } = await import('./places.mjs'); emit(a, await placesIn(store, project, args[0] ?? '.', { lists: args.slice(1), keyDir })); return 0;
    }

    if (sub === 'compare') {
      const { compareIn } = await import('./compare.mjs'); emit(a, await compareIn(store, project, args[0] ?? '.', { made: typeof a.made === 'string' ? a.made : null, real: a.real.filter((x) => typeof x === 'string') })); return 0;
    }

    if (sub === 'stories') {
      if (!store) throw new Said(whichFilm(films, 'cut0 kit stories . --project <id>'));
      const { createGraphDoor } = await import('../door-graph.mjs'); const door = createGraphDoor({ store }); const reader = door.reader();
      if (args[1]) { const { linesOfStory } = await import('./lay-story.mjs'); const out = linesOfStory(store, project, args[0], { story: args[1] === 'chosen' ? null : args[1], reader }); emit(a, { ...out, line: `${out.text.trimEnd()}${out.without.length ? `\n// not in it: ${out.without.join('; ')}` : ''}` }); return 0; }
      // From cut0 itself as the chat of this folder where it answers, so that the person sees who looks for a story; else from its records.
      const { asChat } = await import('./as-chat.mjs'); const said = await asChat({ keyDir, dir: args[0] ?? '.' }, 'read', { uri: `cut0://stories/${encodeURIComponent(project)}/how` });
      const { howToFind } = await import('../stories-how.mjs'); const out = said?.status < 300 && said.out?.how ? said.out : howToFind(store, project, { reader, rules: door.rulingsFor(project).list }); emit(a, { ...out, line: out.how });
      return 0;
    }

    if (sub === 'lay') {
      if (a.instead === true && typeof a.told !== 'string') throw new Said('--instead sends this cut in the place of the last one, so it goes with --told "<what they are told of it>". Nothing was laid.');
      if (!store) throw new Said(whichFilm(films, 'cut0 kit lay . story.txt --project <id>'));
      const [dir = '.', given] = args; let file = given; let told = null; const text = (k) => (typeof a[k] === 'string' ? a[k] : null);
      if (a.story === true) {
        if (a.say.some((l) => !/^\s*(?:song|music|film)\b/i.test(l))) throw new Said('With --story a --say is a line for the whole film: song <file>, 90 s, big at 52 s, or film upright. To change its shots, take its lines first: cut0 kit stories . chosen > story.txt. Nothing was laid.');
        const { linesOfStory } = await import('./lay-story.mjs'); const { createGraphDoor } = await import('../door-graph.mjs'); told = linesOfStory(store, project, dir, { story: given ?? null, reader: createGraphDoor({ store }).reader() }); file = null;
      }
      if (!file && !told && !a.say.length) throw new Said('Say where the story is: cut0 kit lay . story.txt. Or a line of it: --say "V5: 4-7". cut0 kit lay --help says what a line is.');
      let story; try { story = file ? fs.readFileSync(file === '-' ? 0 : path.resolve(file), 'utf8') : ''; } catch { throw new Said(`${file} is not there, or cannot be read. Nothing was laid.`); }
      const { NOT_MADE, layStory } = await import('./lay.mjs'); const whole = (told ? [...a.say, told.text] : [story, ...a.say]).filter(Boolean).join('\n'); const { readInNamed, soundsNamed } = await import('./song-named.mjs'); await readInNamed({ store, project, dir, keyDir }, soundsNamed(whole));
      const out = await layStory(store, project, dir, whole, { short: () => memoryShort(keyDir) });
      if (told) out.line = `Laid from ${told.chosen ? 'their' : 'the'} story ${told.story}, ${JSON.stringify(told.name)}${told.chosen ? '' : ', which they have not chosen'}: ${told.places.length} places, one shot for each. For more shots in a place: cut0 kit stories . ${told.story} > story.txt.${told.without.length ? ` Left out: ${told.without.join('; ')}.` : ''}\n${out.line}`;
      if (a.make !== true && !text('told')) { emit(a, out); return 0; }
      let cut;
      try { cut = await buildKitPreview(dir, { name: text('name'), sent: !!text('told'), told: text('told'), whys: a.why, happens: a.happens, replies: text('replies') ? listIn(a.replies, REPLIES_ARE) : null, setUps: text('set-ups') ? listIn(a['set-ups'], SET_UPS_ARE) : null, instead: a.instead === true, firstMinute: a['first-minute'] === true, whole: a.whole === true, clock: a['no-clock'] !== true, encoder: text('encoder') ?? 'auto', store, project }); } catch (e) {
        // The lists stand by then: whoever says the same lines again would drop or move one more shot.
        e.message = `${out.line.replace(NOT_MADE, '')}\nThe lists are laid, so say none of it again, but there is no cut of them yet: ${e.message}\nThen: cut0 kit ${text('told') ? 'send' : 'preview'}, with the same options but the story and --say.`; throw e;
      }
      cut = await kept(cut, { keyDir, dir }, project);
      emit(a, readyToWatch(await seen(dir, { ...out, ...cut, line: `${out.line.replace(NOT_MADE, '')}\n${cut.line}` }, { store, project }), origin, project));
      return 0;
    }

    if (sub === 'voices') {
      if (!store) throw new Said(whichFilm(films, 'cut0 kit voices . --project <id>'));
      const { voicesIn } = await import('./voices.mjs'); const since = a.since === undefined ? {} : (await import('./new-in-cut.mjs')).anotherSince(args[0] ?? '.', a.since, { store, project });
      emit(a, await voicesIn(store, project, args[0] ?? '.', since));
      return 0;
    }

    if (sub === 'song') {
      if (!store) throw new Said('Say which film it is: cut0 kit song . --project <id>.');
      if (a.names === true) { const { songListIn } = await import('./song-list.mjs'); emit(a, songListIn(store, project)); return 0; }
      const { songCutIn } = await import('./song-cut.mjs'); const { readInNamed } = await import('./song-named.mjs'); await readInNamed({ store, project, dir: args[0] ?? '.', keyDir }, [a.song]);
      emit(a, await songCutIn(args[0] ?? '.', { store, project, song: a.song, length: a.length, within: a.within, big_at: a['big-at'], big: a.big, ends: a.ends, start: a.start, keep: a.keep, without: a.without, use: a.use }));
      return 0;
    }

    if (sub === 'inspect') {
      const dir = args[0] ?? '.';
      const out = inspectFilmKit(dir, {
        prevRef: typeof a.prev === 'string' ? a.prev : 'last',
        curRef: typeof a.cur === 'string' ? a.cur : 'working',
        declared: typeof a.declared === 'string' ? a.declared : null,
        store,
        project,
      });
      emit(a, out);
      return 0;
    }

    if (sub === 'preview' || sub === 'send') {
      const dir = args[0] ?? '.';
      const isSend = sub === 'send' || a.sent === true;
      const out = await buildKitPreview(dir, {
        name: typeof a.name === 'string' ? a.name : null,
        declared: typeof a.declared === 'string' ? a.declared : null,
        sent: isSend,
        told: typeof a.told === 'string' ? a.told : null,
        whys: a.why,
        happens: a.happens,
        replies: typeof a.replies === 'string' ? listIn(a.replies, REPLIES_ARE) : null,
        setUps: typeof a['set-ups'] === 'string' ? listIn(a['set-ups'], SET_UPS_ARE) : null,
        instead: a.instead === true,
        firstMinute: a['first-minute'] === true,
        whole: a.whole === true,
        force: a.force === true,
        clock: a['no-clock'] !== true,
        encoder: typeof a.encoder === 'string' ? a.encoder : 'auto',
        store,
        project,
      });
      emit(a, readyToWatch(await seen(dir, await kept(out, { keyDir, dir }, project), { store, project }), origin, project));
      return 0;
    }

    if (sub === 'used') {
      const { handOver } = await import('./used.mjs'); const dir = args[0] ?? '.'; const given = (k) => typeof a[k] === 'string';
      if (!given('list') && !given('songs') && !given('replies')) throw new Said(`Say where the list is: --list used.tsv, or --list - for what is typed into it. ${USED_IS}`);
      if (a.list === '-' && a.songs === '-') throw new Said('Only one of the two lists can be typed in: give the other one as a file.');
      const textOf = (k) => { if (!given(k)) return null; try { return fs.readFileSync(a[k] === '-' ? 0 : path.resolve(a[k]), 'utf8'); } catch { throw new Said(`There is no list at ${a[k]}.`); } };
      const out = await handOver(dir, { name: given('name') ? a.name : null, text: textOf('list'), songs: textOf('songs'), movie: given('file') ? a.file : null, replies: given('replies') ? listIn(a.replies, REPLIES_ARE, 'Nothing was kept.') : null, store, project });
      const id = out.in_cut0 && out.list ? await versionInCut0(store, project, out.list) : null; const { songs_line: songs, ...rest } = out;
      emit(a, { ...rest, ...(id ? { version: id } : {}), line: [out.line, id && `In cut0 it is ${id}.`, songs && `\n${songs}`].filter(Boolean).join('\n') });
      return 0;
    }

    if (sub === 'shown') {
      const { shownIn } = await import('./shown.mjs');
      const set = Object.fromEntries(['try', 'part', 'idea', 'answer', 'after', 'like'].filter((k) => a[k] !== undefined).map((k) => { if (a[k] === true || a[k] === '') throw new Said(`--${k} needs something after it. cut0 kit shown --help says what.`); return [k, String(a[k])]; }));
      if (a.chat === true) throw new Said('Say which chat: --chat <its id>.');
      emit(a, await shownIn(args[0] ?? '.', { chat: typeof a.chat === 'string' ? a.chat : undefined, set }));
      return 0;
    }

    if (sub === 'next') {
      const dir = args[0] ?? '.';
      const text = (k) => (typeof a[k] === 'string' ? a[k] : null);
      const out = layNext(dir, { from: text('from'), uses: a.use ?? [], name: text('name'), store, project });
      // With what they are told of it, it is made and sent at once.
      if (text('told') && out.changed.length) {
        const cut = await buildKitPreview(dir, { name: out.name, sent: true, told: text('told'), declared: out.declared.map((part) => ({ part, from_frame: 0, to_frame: Infinity })), clock: a['no-clock'] !== true, encoder: text('encoder') ?? 'auto', whole: 'said', store, project });
        emit(a, readyToWatch({ ...out, ...cut, line: `${out.line}\n${cut.line}` }, origin, project));
        return 0;
      }
      if (out.send) out.line += `\nThen send it: ${out.send}`;
      emit(a, out);
      return 0;
    }

    if (sub === 'audition') {
      if (!store) throw new Said('Say which film it is: cut0 kit audition . --project <id>.');
      const text = (k) => (typeof a[k] === 'string' ? a[k] : null); const { auditionIn } = await import('./audition.mjs'); const dir = args[0] ?? '.'; const { readInNamed } = await import('./song-named.mjs'); await readInNamed({ store, project, dir, keyDir }, [a.with ?? []].flat().map((v) => String(v).trim().replace(/@\d+(?:\.\d+)?$/, '')));
      const out = await auditionIn(dir, { store, project, part: text('part'), songs: a.with, on: text('on'), asked: text('asked'), from: text('from'), encoder: text('encoder') ?? 'auto' });
      const ids = []; for (const v of out.versions) { v.version = await versionInCut0(store, project, path.resolve(dir, v.file)); if (v.version) ids.push(v.version); }
      if (origin) { out.for_person = `${out.part} with ${out.versions.length === 1 ? 'the song' : `${out.versions.length} songs`} is ready to listen to: ${ids.length === out.versions.length ? linkTo(origin, ids) : filmAt(origin, project)}`; out.line += `\nEnd your answer to the person with this line, in the language you speak with them. The address opens on this Mac.\n${out.for_person}`; }
      emit(a, out);
      return 0;
    }

    if (sub === 'try') {
      const text = (k) => (typeof a[k] === 'string' ? a[k] : null);
      const out = await tryPart(args[0] ?? '.', { part: text('part'), name: text('name'), why: typeof a.why.at(-1) === 'string' ? a.why.at(-1) : null, asked: text('asked'), from: text('from'), list: text('list'), encoder: text('encoder') ?? 'auto', force: a.force === true, store, project });
      if (out.step === 'done' && store && project) {
        const id = await versionInCut0(store, project, path.resolve(args[0] ?? '.', out.file));
        if (id) out.version = id;
        if (origin) {
          out.for_person = `${out.part}, ${out.name}, is ready to watch beside the one it came from: ${id ? linkTo(origin, [id]) : filmAt(origin, project)}`;
          out.line += `\nEnd your answer to the person with this line, in the language you speak with them. The address opens on this Mac.\n${out.for_person}`;
        }
      }
      emit(a, out);
      return 0;
    }

    if (sub === 'export') {
      const dir = args[0] ?? '.';
      const out = await buildKitExport(dir, {
        name: typeof a.name === 'string' ? a.name : 'export-master',
        res: typeof a.res === 'string' ? a.res : '1080p',
        color: typeof a.color === 'string' ? a.color : 'sdr',
        codec: typeof a.codec === 'string' ? a.codec : 'h264',
        encoder: typeof a.encoder === 'string' ? a.encoder : 'auto',
        previewFile: typeof a.preview === 'string' ? a.preview : null,
        to: typeof a.to === 'string' ? a.to : null,
        verify: a['no-verify'] !== true,
        force: a.force === true,
        store,
        project,
      });
      emit(a, out);
      if (out.verification && !out.verification.ok) return 1;
      return 0;
    }

    if (sub === 'helpers') {
      const tool = args[0];
      if (!tool) {
        console.error('Say which helper: voice-clean, stabilize, vertical, contact-sheet, crop-sheet, or credits-table.');
        return 2;
      }
      if (tool === 'voice-clean') {
        const out = await voiceClean({
          input: a.in,
          output: a.out,
          // --strength is the older way: a filter on the whole sound, and its level evened out.
          ...(a.strength !== undefined && a.much === undefined ? { strength: a.strength } : { much: muchOf(a.much) }),
          loudnorm: a.loudnorm === true,
          toolDir: a.data || usualData ? path.join(path.resolve(a.data ?? usualData), 'bin') : null,
          store,
          project,
          sourceAsset: typeof a.asset === 'string' ? a.asset : null,
        });
        emit(a, out);
        return 0;
      }
      if (tool === 'stabilize') {
        const out = await stabilizeClip({
          input: a.in,
          output: a.out,
          smoothing: a.smoothing !== undefined ? Number(a.smoothing) : 15,
          zoom: a.zoom !== undefined ? Number(a.zoom) : 4,
          encoder: typeof a.encoder === 'string' ? a.encoder : 'auto',
          compareOutput: typeof a.compare === 'string' ? a.compare : null,
          store,
          project,
          sourceAsset: typeof a.asset === 'string' ? a.asset : null,
        });
        emit(a, out);
        return 0;
      }
      if (tool === 'vertical') {
        const out = await smartVerticalCrop({
          input: a.in,
          output: a.out,
          startS: a.start !== undefined ? Number(a.start) : 0,
          endS: a.end !== undefined ? Number(a.end) : null,
          width: a.width !== undefined ? Number(a.width) : 720,
          height: a.height !== undefined ? Number(a.height) : 1280,
          encoder: typeof a.encoder === 'string' ? a.encoder : 'auto',
          store,
          project,
          sourceAsset: typeof a.asset === 'string' ? a.asset : null,
        });
        emit(a, out);
        return 0;
      }
      if (tool === 'contact-sheet' || tool === 'sheet') {
        const out = await buildContactSheet({
          input: a.in,
          output: a.out,
          cols: a.cols !== undefined ? Number(a.cols) : a.rows !== undefined ? 4 : null,
          rows: a.rows !== undefined ? Number(a.rows) : null,
          startS: a.start !== undefined ? Number(a.start) : 0,
          endS: a.end !== undefined ? Number(a.end) : null,
        });
        emit(a, out);
        return 0;
      }
      if (tool === 'crop-sheet') {
        const clips = args.slice(1).map((p) => ({ path: p, t: 0 }));
        const out = await buildCropSheet({
          clips,
          output: a.out,
          cols: a.cols !== undefined ? Number(a.cols) : 3,
        });
        emit(a, out);
        return 0;
      }
      if (tool === 'credits-table') {
        const out = await buildCreditsPhotoTable({
          store,
          project,
          photos: args.slice(1),
          outputJson: a.out,
          outputSheet: typeof a.sheet === 'string' ? a.sheet : null,
          cols: a.cols !== undefined ? Number(a.cols) : 4,
        });
        emit(a, out);
        return 0;
      }
      console.error(`Unknown helper "${tool}": use voice-clean, stabilize, vertical, contact-sheet, crop-sheet, or credits-table.`);
      return 2;
    }

    console.error(`Unknown kit subcommand "${sub}". Run "cut0 kit help".`);
    return 2;
  } finally {
    close();
  }
}
