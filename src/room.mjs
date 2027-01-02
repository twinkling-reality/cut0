// How full this Mac is, how fast that goes, and what of each film takes the room.
//
// A film made with agents leaves large files behind: a shot made again and again, a scene picture by picture, the sound of every take. Nobody
// looks at them until nothing can be saved any more. So cut0 notes now and then how much is free, and goes through the folders the films
// are worked on in, in a process of its own (room-walk.mjs). Out of that comes what can be counted: when the disk is full if it goes on
// as in the last day, and which folders are large and since when nothing new came into them.
//
// Nothing is taken away here. Whether a file is still needed is known by the one who made it, or by the person.
import { execFile, fork } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { MADE_DIR } from './kit/made.mjs';
import { readSwitches } from './work-folders/settings.mjs';
import { readProjectFormat } from './work-folders/project-format.mjs';

const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;
const ROOM_FILE = 'room.json';
// With less than this free a long film in full size cannot be written any more, on whatever Mac.
const LEAST = 10e9;
// What is free goes up and down while a film is made, so less than this says nothing of how fast it goes.
const ENOUGH_H = 6;
// That much more at once: somebody made room, and what was before says nothing of what comes.
const CLEARED = 10e9;
const MOVIE = /\.(?:mp4|mov|m4v|mkv|webm)$/i;
const MOST = 14;
const MADE = path.sep + MADE_DIR;

export const sizeWords = (n) => (n >= 1e10 ? `${Math.round(n / 1e9)} GB` : n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`);
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
const inside = (dir, p) => p === dir || p.startsWith(dir + path.sep);
const freeOn = (dir) => { const s = fs.statfsSync(dir); return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; };

// ---------- what a folder holds ----------

// roots: folders, none inside another. clips: files that are clips of the film; footage: folders with nothing but footage; movies: the folders
// the movies of its cuts lie in. What is none of these is a working file. day: what came in or was written in the day before `now`.
// Where a file has two names it is counted once. Nothing is followed out of the folders, and nothing is fetched that only iCloud has.
export function goThrough({ roots, clips = [], footage = [], movies = [], now = Date.now() }) {
  const isClip = new Set(clips); const seen = new Set();
  const out = { footage: 0, movies: 0, working: 0, day: 0 };
  const node = (name) => ({ name, bytes: 0, last: 0, sub: [] });
  function go(dir, name, kind) {
    const at = node(name);
    const is = kind ?? (footage.includes(dir) ? 'footage' : movies.includes(dir) ? 'movies' : null);
    let list; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return at; }
    for (const e of list) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        const s = go(p, name ? `${name}/${e.name}` : e.name, is);
        at.bytes += s.bytes; at.last = Math.max(at.last, s.last);
        if (s.bytes) at.sub.push(s);
        continue;
      }
      if (!e.isFile()) continue;
      let st; try { st = fs.lstatSync(p); } catch { continue; }
      const id = `${st.dev}:${st.ino}`; if (st.nlink > 1) { if (seen.has(id)) continue; seen.add(id); }
      const bytes = st.blocks * 512;
      // When it came here: a file that was fetched has the dates of the camera. Only the pieces a movie is joined from are marked when they are used.
      const came = dir.endsWith(MADE) ? st.mtimeMs : st.ctimeMs;
      if (now - came < DAY_MS) out.day += bytes;
      const k = isClip.has(p) ? 'footage' : is === 'movies' && !MOVIE.test(e.name) ? 'working' : is ?? 'working';
      out[k] += bytes;
      if (k === 'working') { at.bytes += bytes; at.last = Math.max(at.last, came); }
    }
    return at;
  }
  const tops = roots.map((r) => go(r, roots.length > 1 ? r : '', null));
  return { ...out, folders: largest(tops, out.working) };
}

// The folders that say most of where the working files are: the largest gives way to those in it as long as they tell more, down to MOST.
function largest(tops, all) {
  const least = all / 50; const done = [];
  let open = tops;
  while (open.length && open.length + done.length < MOST) {
    open.sort((a, b) => b.bytes - a.bytes);
    const [x] = open; const into = x.sub.filter((s) => s.bytes >= least);
    if (x.bytes < least * 3 || !into.length) { done.push(open.shift()); continue; }
    open.shift();
    const rest = x.bytes - into.reduce((n, s) => n + s.bytes, 0);
    open.push(...into);
    if (rest >= least) done.push({ ...x, bytes: rest, part: true });
  }
  return [...done, ...open].filter((x) => x.bytes >= least).sort((a, b) => b.bytes - a.bytes).slice(0, MOST)
    .map((x) => ({ folder: x.name || '.', bytes: x.bytes, last: new Date(x.last).toISOString(), ...(x.part ? { rest: true } : {}) }));
}

// ---------- how fast it goes ----------

// Bytes used up in an hour, from what was free: [[time, bytes]], the newest last. null while too little is known.
export function usedPerHour(samples) {
  let i = samples.length - 1;
  while (i > 0 && samples[i][1] - samples[i - 1][1] < CLEARED) i--;
  const of = samples.slice(Math.max(0, i)); const hours = of.length ? (of.at(-1)[0] - of[0][0]) / HOUR_MS : 0;
  if (hours < ENOUGH_H) return null;
  const middle = (l) => l.map((x) => x[1]).sort((a, b) => a - b)[l.length >> 1];
  return (middle(of.slice(0, 3)) - middle(of.slice(-3))) / hours;
}

const readKept = (dataDir) => { try { const k = JSON.parse(fs.readFileSync(path.join(dataDir, ROOM_FILE), 'utf8')); return { free: Array.isArray(k.free) ? k.free : [], at: k.at ?? null, films: Array.isArray(k.films) ? k.films : [] }; } catch { return { free: [], at: null, films: [] }; } };

// { free, total, came_in, full_in_h, little }: what is free now; what came into the films in the last day, null while nobody looked; in how many
// hours it is full at the pace of the last day, null while that is not known or nothing is used up; and whether that is little.
export function roomNow(dataDir, { now = Date.now(), at = freeOn } = {}) {
  const kept = readKept(dataDir); const { free, total } = at(dataDir);
  const rate = usedPerHour([...kept.free.filter(([t]) => now - t < DAY_MS), [now, free]]);
  const came = kept.at && now - kept.at < DAY_MS ? kept.films.reduce((n, f) => n + f.day, 0) : null;
  const hours = rate > 0 ? free / rate : null;
  return { free, total, came_in: came, full_in_h: hours === null ? null : hours < 12 ? Math.round(hours) : Math.round(hours / 6) * 6, little: free < LEAST || (rate === null ? came !== null && came > free : hours !== null && hours < 24) };
}

const hoursWords = (h) => (h < 1 ? 'in less than an hour' : `in about ${h === 1 ? 'an hour' : `${h} hours`}`);
// What goes with any answer to an agent while there is little.
export const littleLine = (r) => `Only ${sizeWords(r.free)} are free on this Mac${r.full_in_h !== null ? `. At the pace of the last day it is full ${hoursWords(r.full_in_h)}` : r.came_in ? `, and ${sizeWords(r.came_in)} came into the films in the last day` : ''}. Before you make more large files, see what takes the room: cut0 kit room`;

// What of a film is where, in lines for an agent.
export function roomLines(r, film) {
  const day = (t) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return [
    `${sizeWords(r.free)} of ${sizeWords(r.total)} are free on this Mac.${r.full_in_h !== null ? ` At the pace of the last day it is full ${hoursWords(r.full_in_h)}.` : ''} ${sizeWords(film.day)} came into this film in the last day.`,
    `Footage ${sizeWords(film.footage)}, movies of its cuts ${sizeWords(film.movies)}, working files ${sizeWords(film.working)}.`,
    ...(film.folders.length ? ['', 'Where the working files are, and when the last one came in:', ...film.folders.map((f) => `${sizeWords(f.bytes).padStart(7)}  ${f.folder}${f.rest ? ' (the rest of it)' : ''}  ${day(f.last)}`)] : []),
    '', 'cut0 takes none of it away, and does not know what is still needed. What you made yourself and need no more you can take away. Anything else only with the yes of the person.',
  ].join('\n');
}

// ---------- the films of this Mac ----------

// A folder that holds two or more folders of footage is one for footage: what else lies in it, such as the originals of small copies, is some too.
// The folder a film is made in (roots) never is.
export function shelves(footage, roots) {
  const held = new Map(); for (const f of footage) { const d = path.dirname(f); if (roots.some((r) => d !== r && inside(r, d))) held.set(d, (held.get(d) ?? 0) + 1); }
  return [...held].filter(([, n]) => n > 1).map(([d]) => d);
}

// The folders of a film as they are on the disk, none inside another, and what in them is what. null where it has none that is there.
export function foldersOfFilm(store, project, switches = { folders: new Map(), last: 0 }) {
  const footage = store.folders(project).filter((f) => !f.reference).map((f) => real(f.path)).filter(Boolean);
  const work = [...readSwitches(store.db, switches).folders].filter(([, s]) => s.on && s.project === project).map(([root]) => real(root)).filter(Boolean);
  const all = [...new Set([...footage, ...work])]; const roots = all.filter((p) => !all.some((o) => o !== p && inside(o, p)));
  if (!roots.length) return null;
  const movies = work.map((w) => { let f = null; try { f = readProjectFormat(w, store, project); } catch { /* nothing says where they lie */ } return path.join(w, f?.previews_dir ?? 'renders'); });
  const clips = store.db.prepare('SELECT path FROM asset_paths WHERE project = ?').all(project).map((r) => r.path).filter((p) => path.isAbsolute(p));
  return { roots, clips, movies, footage: [...footage.filter((f) => !work.some((w) => inside(f, w))), ...shelves(footage, roots)] };
}

// In a process of its own, so that nobody waits for it. began: told which, so that it can be ended.
function apart(what, began) {
  return new Promise((resolve, reject) => {
    const p = fork(new URL('./room-walk.mjs', import.meta.url), [], { cwd: '/', execArgv: [], serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    began(p); let said = null;
    p.on('message', (m) => { if (m === 'awake') p.send(what, () => {}); else said = m; });
    p.on('error', reject);
    p.on('close', () => (said ? resolve(said) : reject(new Error('the folders could not be gone through'))));
  });
}

// Whether Time Machine has a disk to write to: false where it has none, null where that is not known.
const timeMachine = () => new Promise((r) => { execFile('/usr/bin/tmutil', ['destinationinfo', '-X'], { timeout: 5000 }, (e, out) => r(e ? null : /<key>Destinations<\/key>/.test(out))); });

// Kept by the cut0 that runs: what was free every everyMs, and the films gone through once a day, or once an hour while there is little.
export function createRoom({ store, dataDir, walk = apart, at = freeOn, second = timeMachine, now = () => Date.now(), firstMs = 60000, everyMs = 10 * 60000, log = () => {} }) {
  const file = path.join(dataDir, ROOM_FILE); const switches = { folders: new Map(), last: 0 };
  let kept = readKept(dataDir); let going = null; const timers = []; let stopped = false; let child = null;
  const write = () => { const tmp = `${file}.${process.pid}`; fs.writeFileSync(tmp, JSON.stringify(kept), { mode: 0o600 }); fs.renameSync(tmp, file); };
  const state = () => roomNow(dataDir, { now: now(), at });
  async function read() {
    const films = []; const taken = [];
    for (const { id, title } of store.db.prepare('SELECT id, title FROM projects').all()) {
      const of = foldersOfFilm(store, id, switches); if (!of) continue;
      // A folder two films are made in is counted for the first.
      const roots = of.roots.filter((r) => !taken.some((t) => inside(t, r) || inside(r, t))); if (!roots.length) continue;
      taken.push(...roots); films.push({ id, title, ...await walk({ ...of, roots, now: now() }, (p) => { child = p; }) });
      if (stopped) return;
    }
    kept = { ...kept, at: now(), films }; write();
  }
  const again = () => (going ??= read().catch((e) => { if (!stopped) log(`room: ${e.message}`); }).finally(() => { going = null; }));
  async function look() {
    const { free, total } = at(dataDir); const t = now();
    kept = { ...kept, free: [...kept.free.filter(([x]) => t - x < DAY_MS && x < t), [t, free]] };
    try { write(); } catch { /* with no room even for this it is known all the same */ }
    const old = kept.at === null ? Infinity : t - kept.at;
    if (old >= DAY_MS || (old >= HOUR_MS && (state().little || free < total / 10))) await again();
  }
  return {
    start() {
      const go = () => { look().catch((e) => log(`room: ${e.message}`)); };
      timers.push(setTimeout(go, firstMs), setInterval(go, everyMs)); for (const t of timers) t.unref();
    },
    look, state, little: () => { const s = state(); return s.little ? s : null; },
    // For Settings, as it was last read: what is older than ten minutes is read again meanwhile.
    async view() {
      if (now() - (kept.at ?? 0) > 10 * 60000) again();
      return { ...state(), read: kept.at !== null, films: kept.films.map(({ folders, ...f }) => f), time_machine: await second() };
    },
    async stop() { stopped = true; for (const t of timers) clearTimeout(t); child?.kill('SIGKILL'); await going; },
  };
}
