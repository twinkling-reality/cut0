// Every film on this Mac in one read, for an agent whose person is confused about them (`cut0 films`): what each is
// called, how many clips it has, which folders they come from and how each stands, which chats are connected, when it
// was last worked in, how much waits for the person, and what looks wrong, as plain facts. The lead's key alone reads
// it, as it alone asks (film-changes.mjs): a chat hears of its own film and of no other.
//
// It holds counts, titles and the names of folders. No path, nothing anybody said, wrote or noted, no name of a
// person and no title a chat was given. A folder has an id here, f and a number, which a change can name.
import fs from 'node:fs';
import path from 'node:path';
import { copyIndexOf } from '../copies.mjs';
import { listed, plain, plural, quoted } from '../agent-loop/words.mjs';

export const FOLDER = /^f\d{1,12}$/;
export const inside = (dir, root) => dir === root || dir.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
// So many clips, stills and sounds in words.
export const counts = ({ clips = 0, stills = 0, sounds = 0 }) => { const all = [[clips, 'clip'], [stills, 'still'], [sounds, 'sound']].filter(([n]) => n); return all.length ? listed(all.map(([n, one]) => plural(n, one))) : 'no footage'; };
export const nameOf = (p) => plain(path.basename(p)) || 'a folder';
// Every path under a folder: from the first of the two up to, and not with, the second.
export const under = (folder) => { const base = folder.endsWith(path.sep) ? folder : folder + path.sep; return [base, `${base.slice(0, -1)}0`]; };

const wordsOf = (title) => title.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
// How many letters differ, never more than `most` looked for.
function apart(a, b, most) {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
// Titles somebody may take for one another: the same words, all the words of one in the other, or a letter or two apart.
export function alike(a, b) {
  const [x, y] = [wordsOf(a), wordsOf(b)];
  if (!x.length || !y.length) return false;
  const [few, many] = x.length <= y.length ? [x, y] : [y, x];
  if (few.every((w) => many.includes(w))) return true;
  const [s, t] = [x.join(''), y.join('')];
  return s === t || (Math.min(s.length, t.length) >= 5 && apart(s, t, 2) <= 2);
}

// ingest: createOwnerIngest's. chats: createChats's. called(project): what the person calls its chats, by lane.
// waiting(): Map of film to how many things wait for the person there.
export function createFilmsOverview({ store, ingest, chats, called = () => ({}), waiting = async () => new Map(), here = (dir) => fs.existsSync(dir) }) {
  const { db } = store;
  const counted = ({ video = 0, image = 0, audio = 0 } = {}) => ({ clips: video, ...(image ? { stills: image } : {}), ...(audio ? { sounds: audio } : {}) });
  const clipsOf = (id) => counted(store.getProject(id)?.assets);
  // The folders a film has now, and how many clips are in each: another file of a clip is no second one, as in the film.
  function foldersOf(project) {
    const files = db.prepare('SELECT DISTINCT a.id, a.type FROM asset_paths p JOIN assets a ON a.id = p.asset WHERE p.project = ? AND p.path >= ? AND p.path < ?');
    const { siblingsOf } = copyIndexOf(store, project);
    return db.prepare('SELECT path, event, reference FROM folders WHERE project = ? ORDER BY event').all(project).map((f) => {
      const had = new Set();
      const n = {};
      for (const { id, type } of files.all(project, ...under(f.path))) { if (!siblingsOf.get(id)?.some((x) => had.has(x))) n[type] = (n[type] ?? 0) + 1; had.add(id); }
      return { id: `f${f.event}`, path: f.path, reference: !!f.reference, ...counted(n) };
    });
  }

  async function read() {
    const waits = await waiting();
    const all = store.listProjects({ undone: true });
    const on = new Set(store.listProjects().map((p) => p.id));
    const films = [];
    const at = [];
    for (const p of all.filter((x) => on.has(x.id))) {
      const names = called(p.id);
      const folders = foldersOf(p.id);
      for (const f of folders) at.push({ film: p, ...f });
      films.push({
        id: p.id, title: plain(p.title), ...clipsOf(p.id),
        folders: folders.map(({ path: dir, reference, ...f }) => {
          const { state = 'added', line = null } = ingest.progress(p.id, dir) ?? {};
          return { ...f, name: nameOf(dir), ...(reference ? { reference } : {}), state, line, ...(here(dir) ? {} : { missing: true }) };
        }),
        chats: chats.view(p.id).chats.filter((c) => c.live).map((c) => ({ lane: c.lane, name: names[c.lane] ?? null, heard: c.heard })),
        last_worked: p.last_worked ?? p.time, waits: waits.get(p.id) ?? 0,
      });
    }
    films.sort((a, b) => String(b.last_worked).localeCompare(String(a.last_worked)));
    const off = all.filter((x) => !on.has(x.id)).map((p) => ({ id: p.id, title: plain(p.title), ...clipsOf(p.id) }));
    return { films, off_list: off, wrong: wrongIn(films, at) };
  }

  // What looks wrong: { what, films, line }. It says what is so and never which film was meant.
  function wrongIn(films, at) {
    const of = (f) => `${quoted(f.title)} (${f.id})`;
    const out = [];
    for (const [i, a] of at.entries()) for (const b of at.slice(i + 1)) {
      if (a.film.id === b.film.id) continue;
      const films = [a.film.id, b.film.id];
      if (a.path === b.path) out.push({ what: 'folder', films, folder: a.id, line: `The folder ${quoted(nameOf(a.path))} is in two films: ${of(a.film)} as ${a.id}, ${counts(a)}, and ${of(b.film)} as ${b.id}, ${counts(b)}.` });
      else if (inside(a.path, b.path) || inside(b.path, a.path)) {
        const [out_, in_] = inside(a.path, b.path) ? [b, a] : [a, b];
        out.push({ what: 'folder', films, folder: in_.id, line: `The folder ${quoted(nameOf(in_.path))} (${in_.id}) of ${of(in_.film)} is inside ${quoted(nameOf(out_.path))} (${out_.id}) of ${of(out_.film)}.` });
      }
    }
    for (const f of films) {
      if (!f.clips && !f.stills && !f.sounds) out.push({ what: 'empty', films: [f.id], line: f.folders.length ? `${of(f)} has ${plural(f.folders.length, 'folder')} and no clip.` : `${of(f)} has no footage.` });
      for (const x of f.folders) if (x.missing) out.push({ what: 'missing', films: [f.id], folder: x.id, line: `The folder ${quoted(x.name)} (${x.id}) of ${of(f)} is not on this Mac now.` });
    }
    for (const [i, a] of films.entries()) for (const b of films.slice(i + 1)) if (alike(a.title, b.title)) out.push({ what: 'titles', films: [a.id, b.id], line: `Two films have titles that are much alike: ${of(a)} and ${of(b)}.` });
    return out;
  }
  return { read, foldersOf, clipsOf };
}
