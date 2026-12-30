// What the made pieces of a film are made of: a picture with an effect on it, a voice cleaned and laid under music, a file an
// editor renders and lays in the film in the place of the footage. cut0 has no clip of that name, so by itself it would say of
// the seconds inside that the film does not have them.
//
// What is inside is known from two places: the list INSIDE.tsv an editor keeps by hand, and what cut0 found by holding the
// footage against the piece (made-work.mjs). The hand-written one goes first. Both are kept in the log as records of the
// project alone, of class N since they hold file names, one for each piece and state of its file.
//
// This module reads them, and says which made pieces a followed version plays and when. It opens no file.
import path from 'node:path';
import { AUDIO_EXT, VIDEO_EXT } from './media.mjs';

export const INSIDE = 'made.inside'; // { folder, media, kind, file: { bytes, time }, by: 'said' | 'found', parts, song?, gone? }
export const LAID = 'made.laid'; // { folder, dir, pieces: [{ table, file, from, to }] }: the movies laid over a list (PIECES.tsv), in frames
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const extOf = (name) => path.extname(String(name ?? '')).toLowerCase();
export const kindOfPiece = (name) => (VIDEO_EXT.has(extOf(name)) ? 'picture' : AUDIO_EXT.has(extOf(name)) ? 'sound' : null);
export const baseOfPiece = (name) => path.basename(String(name)).normalize('NFC');
const stem = (name) => baseOfPiece(name).slice(0, baseOfPiece(name).length - extOf(name).length).toLowerCase();

// INSIDE.tsv: file media in out from to what. file is the piece, media the clip, in and out seconds of the clip, from
// and to frames of the piece. Gives Map(the piece's name without its ending -> [{ media, in, out, from, to }]).
export function parseInsideTsv(text) {
  const [head = '', ...rows] = String(text ?? '').replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#')); const names = head.split('\t').map((h) => h.trim().toLowerCase()); const at = Object.fromEntries(['file', 'media', 'in', 'out', 'from', 'to'].map((k) => [k, names.indexOf(k)])); const out = new Map();
  if (Object.values(at).some((i) => i < 0)) return out;
  for (const r of rows) {
    const c = r.split('\t'); const word = (k) => (c[at[k]] ?? '').trim(); const n = (k) => (word(k) === '' ? NaN : Number(word(k))); const x = { media: word('media'), in: n('in'), out: n('out'), from: n('from'), to: n('to') };
    if (!word('file') || !x.media || !(x.out > x.in) || !(x.to > x.from)) continue;
    const k = stem(word('file')); out.set(k, [...(out.get(k) ?? []), x]);
  }
  return out;
}
// A song or an effect, by what a list calls it or by its folder: a made sound in which nobody of the footage is to be heard.
const SONG = /^(?:music|song|score|sfx|fx|effects?|foley|whoosh|title)/i; const SONG_DIR = /(?:^|\/)(?:music|songs?|sfx|sound[-_ ]?effects)\//i;
export const nobodyIn = (role, media) => SONG.test(role ?? '') || SONG_DIR.test(media ?? '');
export const saidOfPiece = (inside, name) => inside?.get(stem(name)) ?? null;

// The made pieces a state of a version's file plays: [{ media, kind, from_s, to_s, in_s, speed, over? }], from_s counted as the
// list's own seconds. isClip(media): whether cut0 has a clip of that name. laid: the movies laid over this list.
export function piecesOf(v, isClip, laid = [], fps = v.fps ?? null) {
  const out = []; let t = 0;
  for (const s of v.shots ?? []) {
    const speed = Math.abs(s.speed ?? 100) / 100 || 1; const lasts = typeof s.in === 'number' && typeof s.out === 'number' ? (s.out - s.in) / speed : 0; const [from_s, to_s] = s.rec && fps ? [s.rec[0] / fps, s.rec[1] / fps] : [t, t + lasts]; t = to_s;
    if (s.asset || s.unusable || !s.media || kindOfPiece(s.media) !== 'picture' || isClip(s.media) || !(to_s > from_s)) continue;
    out.push({ media: s.media, kind: 'picture', from_s, to_s, in_s: s.in ?? 0, speed });
  }
  for (const [media, in_s, from_s, to_s] of v.sounds ?? []) if (media && kindOfPiece(media) && typeof from_s === 'number' && to_s > from_s && !isClip(media)) out.push({ media, kind: 'sound', from_s, to_s, in_s: in_s ?? 0, speed: 1 });
  if (fps) for (const p of laid) if (kindOfPiece(p.file) === 'picture') out.push({ media: p.file, kind: 'picture', from_s: p.from / fps, to_s: p.to / fps, in_s: 0, speed: 1, over: true });
  return out;
}

// What of a clip is in a stretch of a piece, by what is known of the piece: [{ asset | media, in, out, from_s, to_s }] in the seconds of the list.
export function partsIn(piece, parts) {
  const end = piece.in_s + (piece.to_s - piece.from_s) * piece.speed;
  return parts.flatMap((p) => {
    const [a, b] = [Math.max(p.from_s, piece.in_s), Math.min(p.to_s, end)]; if (b - a < 0.02) return []; const k = (p.out - p.in) / (p.to_s - p.from_s); const at = (x) => piece.from_s + (x - piece.in_s) / piece.speed;
    return [{ ...p, in: p.in + (a - p.from_s) * k, out: p.in + (b - p.from_s) * k, from_s: at(a), to_s: at(b) }];
  });
}

// The records of the log: of(project, folder, media) gives what is known of a piece or null, laid(project, folder, dir, table) the movies laid over a list.
export function createMadeKnown(store) {
  const rows = store.db.prepare(`SELECT o.event AS event, o.project AS project, o.name AS name, o.value AS value FROM main.observations o WHERE o.name IN ('${INSIDE}', '${LAID}') AND o.asset IS NULL AND o.project = ? AND o.event > ? ORDER BY o.event`);
  const projects = store.db.prepare('SELECT id FROM projects'); let inside = new Map(); let laid = new Map(); const taken = new Map(); let learned = 0;
  return {
    forget() { inside = new Map(); laid = new Map(); taken.clear(); },
    read() {
      for (const { id } of projects.all()) for (const r of rows.all(id, taken.get(id) ?? 0)) {
        taken.set(id, r.event); const v = parse(r.value); if (!v) continue;
        learned++; const key = `${id}\0${v.folder}\0${v.media}`;
        if (r.name === INSIDE) { inside.delete(key); inside.set(key, { ...v, project: id }); } else laid.set(`${id}\0${v.folder}\0${v.dir}`, v);
      }
    },
    of: (project, folder, media) => inside.get(`${project}\0${folder}\0${media}`) ?? null,
    laidOver(project, folder, file) { const dir = path.dirname(file ?? ''); const v = laid.get(`${project}\0${folder}\0${dir === '.' ? '' : dir}`); const table = path.basename(file ?? '').toLowerCase(); return (v?.pieces ?? []).filter((p) => path.basename(p.table).toLowerCase() === table); },
    // By the name of its file alone, as a cut that was sent has its lists in another folder: what was last learned of it.
    named: (project, media) => [...inside.values()].findLast((v) => v.project === project && baseOfPiece(v.media) === baseOfPiece(media)) ?? null,
    get size() { return learned; },
    laidIn: (project, folder, dir) => laid.get(`${project}\0${folder}\0${dir}`) ?? null,
  };
}

// The made pictures of a version (version-shots.mjs shownBy) as pieces that say what is inside, one for each clip in them:
// where a part of one is not known, only that part is not.
export const picturesInside = (made = []) => made.filter((p) => p.kind === 'picture').flatMap((p) => (p.shots ?? []).map((s) => ({ at: s.at, end: s.end, shots: [s] })));

// How it is known that the film has some seconds, in words: "heard in the film inside s4-voice-v1.wav". use: { heard, piece }.
// names: whether file names may be told. What an agent is answered through cut0's door has none (follower.mjs countsOut).
export function howUsed(use, names) {
  if (!use.piece && !use.heard) return null;
  const inside = !use.piece ? ' under another picture' : names ? ` inside ${baseOfPiece(use.piece)}` : ` inside a made ${use.heard ? 'sound' : 'picture'}`;
  return `${use.heard ? 'heard' : 'seen'} in the film${inside}`;
}
const clock = (s) => { const t = Math.max(0, Math.round(s)); return `${t >= 3600 ? `${Math.floor(t / 3600)}:${String(Math.floor(t / 60) % 60).padStart(2, '0')}` : Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
// What stays unexplained, said once: "14 made pieces of the film are not known inside". open: [{ media, kind, at_s, end_s, part, off, maybe }].
export function openSaid(open, names, most = 6) {
  if (!open.length) return null; const one = open.length === 1;
  const each = open.slice(0, most).map((p) => `${names ? baseOfPiece(p.media) : `a ${p.kind}`} at ${clock(p.at_s)} to ${clock(p.end_s)}${p.off ? ` of ${p.part ?? 'its part'}` : ''}`);
  return `${open.length} made ${one ? 'piece' : 'pieces'} of the film ${one ? 'is' : 'are'} not known inside: ${each.join(', ')}${open.length > most ? ` and ${open.length - most} more` : ''}. A clip that is said not to be in the film may be in ${one ? 'it' : 'one of them'}.`;
}
