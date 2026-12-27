// A cut that was sent, laid out from its own lists with everything a clip can say of itself, for whoever shows a place
// of it another way (craft.mjs) or looks for places like it (craft-next.mjs).
//
//   lays.of(project, name)    { film, fps, lay, movie, sound, size, clipOf }: the cut as one film (without-it.mjs), its movie where
//                             its pictures, and where its sound, can be taken from it, its address where a page plays it, and
//                             the size its clips are made in
//   lays.help(project, laid)  what planOf asks of the clips: how long one is, where its camera stands still, is calmer or goes
//                             another way, and where the beats of the song fall
//
// A file is read only where it is a clip of the film or a picture or a sound that lies in the film's own folder, in one of
// its folders of footage or in one the person has cut0 follow for it: never another because a list names it. What a list
// names and cannot be read stays in the cut, with why (`lost`): gone, held, away (in a folder that is none of these), broken,
// or later (a clip in colours no screen shows, whose copy to play is not made yet). A clip is seen from the copy cut0 plays, whose
// colours are a screen's, and heard from the file it was filmed in.
import fs from 'node:fs';
import path from 'node:path';
import { cameraMoves } from './footage/camera-moves.mjs';
import { parseEditTableTsv } from './edit-table-parse.mjs';
import { stillAt } from './ingest/place.mjs';
import { AUDIO_EXT, inside, isMadeAgain, STILL_EXT, VIDEO_EXT } from './media.mjs';
import { clipOfRow } from './sent-films.mjs';
import { clipSignals } from './shot-signals.mjs';
import { RULES } from './techniques.mjs';
import { frameOf } from './kit/init.mjs';
import { layOf, loudAt } from './without-it.mjs';
import { mediaOf, smallSize } from './without-made.mjs';
import { readProjectFormat } from './work-folders/project-format.mjs';
import { readSwitches } from './work-folders/settings.mjs';

export const READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
// The movie and the lists are of one cut when they are as long, to this many seconds.
const AS_LONG_S = 0.25;
// How far from where a shot begins another moment of its clip has to be, and how far from the same way the camera goes
// there (the cosine between the two), where it goes anywhere.
const AWAY_S = 1;
const OTHER_WAY = 0.5;
// The camera is much calmer where it moves at most this share of what it does in the shot, and no look at it there is a
// move of its own (RULES.PAN_LEAST a second, or this much nearer or farther, footage/derived-vision.mjs). A stretch shorter
// than the shot is held only against a start of the shot that moves by more than this. cut0's own.
const CALM_SHARE = 1 / 3;
const NEARER_LEAST = 0.14;
const MOVES_LEAST = 0.05;
// What the sound of another shot may reach into one at its ends is heard as the joint; from UNHEARD_DB down nobody hears a
// sound. How loud it is was measured over HEARD_S each time (loudness.momentary), and is kept by where that ends.
const JOIN_S = 0.5;
const UNHEARD_DB = -60;
const HEARD_S = 0.4;

const real = (file) => { try { return fs.realpathSync(file); } catch { return null; } };
const kindOf = (file) => { const x = path.extname(file).toLowerCase(); return STILL_EXT.has(x) ? 'still' : VIDEO_EXT.has(x) || AUDIO_EXT.has(x) ? 'plays' : null; };
export const movesAt = (frames, t) => {
  let best = null;
  for (const f of frames ?? []) if (Array.isArray(f.moves) && Math.abs(f.t - t) <= 0.5 && (!best || Math.abs(f.t - t) < Math.abs(best.t - t))) best = f;
  return best ? best.moves : null;
};

// The pieces made in the place of shots, from the table beside the lists: [{ table, file, from, to }].
function piecesIn(dir) {
  let text;
  try { text = fs.readFileSync(path.join(dir, 'PIECES.tsv'), 'utf8'); } catch { return []; }
  const [head = [], ...rows] = text.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#')).map((l) => l.split('\t').map((c) => c.trim()));
  const at = (row, name) => row[head.indexOf(name)] ?? '';
  return rows.map((r) => ({ table: at(r, 'table'), file: at(r, 'file'), from: Number(at(r, 'from')), to: Number(at(r, 'to')) })).filter((p) => p.file && p.to > p.from);
}

// How much the camera moves from a to b of a clip, by the looks at it, one a second: { mean, calm }; null where they do not
// cover all of it.
function movesIn(frames, a, b) {
  const list = (frames ?? []).filter((f) => (Array.isArray(f.moves) || typeof f.grow === 'number') && f.t + 0.5 > a + 1e-3 && f.t - 0.5 < b - 1e-3);
  if (!list.length || list[0].t - 0.5 > a + 0.1 || list.at(-1).t + 0.5 < b - 0.1 || list.some((f, i) => i && f.t - list[i - 1].t > 1.5)) return null;
  const of = (f) => [Math.hypot(...(f.moves ?? [0, 0])), Math.abs(f.grow ?? 0)];
  return { mean: list.reduce((n, f) => n + of(f)[0] + of(f)[1], 0) / list.length, calm: list.every((f) => of(f)[0] < RULES.PAN_LEAST && of(f)[1] < NEARER_LEAST) };
}

// How large the folder of a film says that it is; nothing where it does not.
function sizeSaid(root) {
  const { width, height } = readProjectFormat(root);
  return width > 0 && height > 0 ? { width, height } : {};
}

export function createLays({ store, previews, filmCut }) {
  const kept = new Map();
  const MOST = 4;
  const switches = { folders: new Map(), last: 0 };
  // The folders of the film whose files may be read, each while it is still the one the person gave.
  const foldersOf = (project) => [
    ...store.folders(project).map((f) => f.path),
    ...[...readSwitches(store.db, switches).folders].filter(([, sw]) => sw.on && sw.project === project).map(([folder]) => folder),
  ].filter(stillAt);

  async function read(project, from, film) {
    const tl = from.cut(film.name);
    const root = from.root ? real(from.root) : null;
    const roots = [root, ...foldersOf(project).map(real)].filter(Boolean);
    const clipOf = clipOfRow(store, project, from.root);
    const same = (id) => from.kept.canonicalOf.get(id) ?? id;
    const assets = new Map();
    const assetOf = (id) => { if (!assets.has(id)) assets.set(id, store.heldOf(id) === true ? null : store.getAsset(id)); return assets.get(id); };
    // A file a list names that is no clip: { file, is } where it may be read, else { lost }.
    const gone = new Set();
    async function own(named, wants) {
      const said = named && (root || path.isAbsolute(named)) ? path.resolve(root ?? '/', named) : null;
      const at = said && real(said);
      if (!at) { if (said) gone.add(said); return { lost: 'gone' }; }
      if (!inside(at, roots)) return { lost: 'away' };
      const is = kindOf(at) && fs.statSync(at).isFile() ? await mediaOf(at) : null;
      if (!is || (wants === 'snd' && !is.sound) || (wants === 'pic' && !is.width)) return { lost: 'broken' };
      return wants === 'pic' && is.hlg ? { lost: 'later', is, heard: at } : { file: at, is };
    }
    // What is known of a file by its path: how long it is, whether it has sound, whether it is a still, and which clip.
    const files = new Map();
    const lists = [];
    for (const part of tl.parts) {
      if (!part.list) continue;
      const { rows } = parseEditTableTsv(fs.readFileSync(part.list, 'utf8'), { part: part.name });
      for (const r of rows) {
        const id = r.kind === 'pic' || r.kind === 'snd' ? clipOf(r.file, r.media) : null;
        const a = id && assetOf(id);
        if (id) r.asset = same(id);
        const filmed = a ? store.assetPaths(id).map((x) => x.path).find((x) => fs.existsSync(x)) ?? null : null;
        // At another speed every frame that was filmed is wanted, where a screen shows its colours as they are.
        const deep = a?.plan?.hdr || ['arib-std-b67', 'smpte2084'].includes(a?.color?.transfer);
        const plays = a ? previews.fileFor(id)?.path ?? null : null;
        const seen = (r.speed !== 100 && !deep ? filmed : null) ?? plays ?? filmed;
        let is = { file: null };
        if (a) is = !seen ? { lost: 'gone' } : r.kind === 'pic' && deep && !plays ? { lost: 'later' } : { file: seen };
        else if (id) is = { lost: 'held' };
        else if ((r.kind === 'pic' || r.kind === 'snd') && (r.file || r.media)) is = await own(r.file, r.kind);
        if (!a) r.key = id ? same(id) : r.file ?? r.media;
        else if (!seen) for (const x of store.assetPaths(id)) gone.add(x.path);
        // Of a clip, or of a file that is there, it is known whether it is heard at all.
        r.mute = a ? !a.sound : is.is ? !is.is.sound : kindOf(r.file ?? '') === 'still';
        r.lost = is.lost ?? null;
        r.file = is.file ?? null;
        r.heard = filmed ?? is.heard ?? r.file;
        if (r.file && !files.has(r.file)) {
          const m = a ? { lasts: a.type === 'image' ? Infinity : Number(a.duration) || 0, sound: !!a.sound, still: a.type === 'image' }
            : { lasts: kindOf(r.file) === 'still' ? Infinity : is.is.lasts ?? 0, sound: is.is.sound, still: kindOf(r.file) === 'still' };
          files.set(r.file, { ...m, asset: id ? same(id) : null });
        }
      }
      const pieces = [];
      for (const p of piecesIn(path.dirname(part.list)).filter((x) => x.table === path.basename(part.list))) { const is = await own(p.file, 'pic'); pieces.push({ ...p, file: is.file ?? null, lost: is.lost ?? null }); }
      lists.push({ from: Math.round(part.start_s * tl.fps), rows, pieces });
    }
    const lay = layOf(lists, tl.fps, { sounding: (file) => files.get(file)?.sound ?? false });
    const movie = from.file(film.name);
    const is = movie ? await mediaOf(movie) : null;
    const one = is ? null : lay.pics.find((p) => p.file)?.file;
    const first = is ?? (one ? await mediaOf(one) : null);
    // As long as the lists, it is what they say.
    const whole = !!is && Math.abs((is.lasts ?? 0) - lay.end / tl.fps) <= AS_LONG_S;
    return {
      film, fps: tl.fps, lay, tl, files, gone, assetOf, sameAs: same, full: first?.width ? Math.min(first.width, first.height) : null,
      url: from.url(tl.video_url, film.name, false),
      movie: whole && !is.hlg ? movie : null, sound: whole && is.sound ? movie : null,
      size: smallSize(first?.width && first?.height ? first : { width: 1920, height: 1080 }),
      frame: frameOf(root ? { ...first, ...sizeSaid(root) } : first),
    };
  }

  // Of the cut that is named, or the newest; null where there is none.
  async function of(project, name) {
    const from = filmCut.reader(project);
    const film = from.films.find((f) => f.name === (name || from.current));
    if (!film) return null;
    const clips = store.db.prepare('SELECT COUNT(*) AS n, MAX(event) AS e FROM asset_paths WHERE project = ?').get(project);
    const held = store.db.prepare('SELECT COUNT(*) AS n, MAX(event) AS e FROM holds').get();
    const movie = from.file(film.name);
    const key = [film.date, clips.n, clips.e, held.n, held.e, from.current, movie, movie && fs.statSync(movie, { throwIfNoEntry: false })?.mtimeMs, ...foldersOf(project)].join('\u0000');
    const at = `${project}\u0000${film.name}`;
    let was = kept.get(at);
    // A file that was gone may be back, on a disk that is there again, and one that was read may be gone.
    const other = ({ gone, files }) => [...gone].some((file) => fs.existsSync(file)) || [...files.keys()].some((file) => !isMadeAgain(file) && !fs.existsSync(file));
    if (was?.key !== key || other(await was.laid)) {
      was = { key, laid: read(project, from, film) };
      was.laid.catch(() => { if (kept.get(at) === was) kept.delete(at); });
      kept.set(at, was);
      while (kept.size > MOST) kept.delete(kept.keys().next().value);
    }
    return was.laid;
  }

  function help(project, { lay, files, movie, sound }) {
    const moves = cameraMoves(store, project, READER);
    const framesOf = (id) => clipSignals(store.db, project, id).values.get('vision.frames')?.frames ?? null;
    const lasts = (p) => files.get(p.file)?.lasts ?? 0;
    const looksAt = (p) => { const id = files.get(p.file)?.asset; return id ? framesOf(id) : null; };
    const heard = new Map();
    const soundOf = (id) => { if (id && !heard.has(id)) heard.set(id, clipSignals(store.db, project, id).values.get('loudness.momentary') ?? null); return heard.get(id) ?? null; };
    const long = (p) => (p.end - p.at) / lay.fps;
    // From where the camera is calmest for so long, where that is much less than it moves in the shot, or in its first
    // seconds when it is shorter.
    function calm(p, for_s, least = 0) {
      const frames = looksAt(p);
      const shot = movesIn(frames, p.in, p.in + for_s);
      if (!shot || shot.mean < least) return null;
      const end = lasts(p) - for_s;
      const all = [...new Set([...frames.map((f) => Math.max(0, f.t - 0.5)), end])].filter((t) => t >= 0 && t <= end + 1e-3).map((t) => ({ t, ...movesIn(frames, t, t + for_s) }));
      return all.filter((x) => x.calm && x.mean <= shot.mean * CALM_SHARE).sort((x, y) => x.mean - y.mean || Math.abs(x.t - p.in) - Math.abs(y.t - p.in))[0]?.t ?? null;
    }
    return {
      lasts, movie: { pictures: !!movie, sound: !!sound }, calm: (p, for_s) => calm(p, for_s),
      seen: (p) => !!looksAt(p)?.length,
      calmFor(p, for_s, least) {
        for (let s = Math.ceil(for_s) - 1; s >= least; s--) {
          const at = this.still(p, s);
          if (at !== null && movesIn(looksAt(p), p.in, p.in + s)?.mean >= MOVES_LEAST) return { at, lasts: s, still: true };
          const less = calm(p, s, MOVES_LEAST);
          if (less !== null) return { at: less, lasts: s, still: false };
        }
        return null;
      },
      // How much the camera moves in a shot, and how loud it is there with all that is heard in it, a song under it too, in
      // dB; null where that was not measured.
      moves: (p) => ((p.speed || 100) === 100 ? movesIn(looksAt(p), p.in, p.in + long(p))?.mean ?? null : null),
      loud(p) {
        const edge = Math.min(JOIN_S, long(p) / 4) * lay.fps;
        let [sum, n] = [0, 0];
        for (let f = p.at + edge; f < p.end - edge; f += lay.fps / 4, n++) {
          for (const s of lay.sounds.filter((x) => x.at <= f && x.end > f)) {
            const gain = loudAt(s, f);
            if (gain <= UNHEARD_DB) continue;
            const { t0, step, values } = soundOf(files.has(s.file) ? files.get(s.file).asset : s.key) ?? {};
            const k = Math.round((s.in + (f - s.at) / lay.fps + HEARD_S / 2 - t0) / step);
            const db = values?.[k < 0 ? 0 : k];
            if (typeof db !== 'number') return null;
            sum += 10 ** ((db + gain) / 10);
          }
        }
        return n ? 10 * Math.log10(sum / n + 1e-9) : null;
      },
      // The stretch nearest to where the shot begins.
      still(p, for_s) {
        const id = files.get(p.file)?.asset;
        const list = (id && moves.get(id)?.facts || []).filter((f) => f.kind === 'camera_motion' && f.label === 'locked' && f.to_s - f.from_s >= for_s);
        const at = list.map((f) => Math.min(Math.max(p.in, f.from_s), f.to_s - for_s)).sort((a, b) => Math.abs(a - p.in) - Math.abs(b - p.in))[0];
        return at === undefined || at + for_s > lasts(p) + 1e-3 ? null : at;
      },
      unlike(before, p, for_s) {
        const [a, b] = [before, p].map((x) => files.get(x.file)?.asset);
        const out = before.in + ((before.end - before.at) / lay.fps) * ((before.speed || 100) / 100);
        const goes = a && movesAt(framesOf(a), out);
        if (!goes || !b) return null;
        const size = Math.hypot(...goes);
        const other = (m) => { const s = Math.hypot(...m); return s < RULES.PAN_LEAST || (m[0] * goes[0] + m[1] * goes[1]) / (s * size) < OTHER_WAY; };
        return (framesOf(b) ?? []).map((f) => ({ t: Math.max(0, f.t - 0.5), m: f.moves })).filter((x) => Array.isArray(x.m) && Math.abs(x.t - p.in) >= AWAY_S && x.t + for_s <= lasts(p) && other(x.m))
          .sort((x, y) => Math.abs(x.t - p.in) - Math.abs(y.t - p.in))[0]?.t ?? null;
      },
      get beats() { return songsIn(store, project, { lay, files }).flatMap((s) => s.beats).sort((a, b) => a - b); },
    };
  }
  return { of, help };
}

// The songs of a cut, each with the beats and the loud moments heard of it, in frames of the cut.
export function songsIn(store, project, { lay, files }) {
  // What the newest listening to a song found, where more than one did.
  const found = (id, name) => {
    const rows = store.db.prepare('SELECT run, in_s, value FROM observations WHERE project = ? AND asset = ? AND name = ? ORDER BY CAST(substr(run, 2) AS INTEGER) DESC, event').all(project, id, name);
    return rows.filter((r) => r.run === rows[0].run).map((r) => ({ in_s: r.in_s, ...JSON.parse(r.value) }));
  };
  const known = new Map();
  const heardOf = (id) => { if (!known.has(id)) known.set(id, { beats: found(id, 'music.beats')[0]?.beats ?? [], marks: found(id, 'music.mark').filter((m) => ['drop', 'lift'].includes(m.kind) && Number.isFinite(m.in_s)) }); return known.get(id); };
  return lay.sounds.flatMap((s) => {
    const id = files.has(s.file) ? files.get(s.file).asset : s.key;
    const { beats, marks } = id ? heardOf(id) : { beats: [], marks: [] };
    if (!beats.length && !marks.length) return [];
    const at = (t) => s.at + (t - s.in) * lay.fps;
    const here = (f) => f >= s.at && f < s.end;
    return [{ asset: id, at: s.at, end: s.end, beats: beats.map(at).filter(here), marks: marks.map((m) => ({ kind: m.kind, at: at(m.in_s) })).filter((m) => here(m.at)) }];
  });
}
