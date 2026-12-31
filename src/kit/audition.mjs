// cut0 kit audition: one finished part with up to three songs, a version of it for each (try.mjs), so that the owner plays them side by
// side and chooses, as they choose between any versions (choices.mjs). Each song comes in on a full hit of its own at one second of the
// part, all are set as loud as the quietest of them, and each goes down under what is spoken. Nothing of the film as it stands is touched.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { createGraphDoor } from '../door-graph.mjs';
import { EDIT_TABLE_COLUMNS, parseEditTableTsv } from '../edit-table-parse.mjs';
import { clipOfRow } from '../sent-films.mjs';
import { createSongEars } from '../song-ears.mjs';
import { layUnder, readScene } from '../song-for-scene.mjs';
import { filesIn } from './files-in.mjs';
import { knowledge, loudOver } from './lay-know.mjs';
import { keysOf, r4 } from './lay-rows.mjs';
import { songMarks } from './lay-shots.mjs';
import { clock, tryPart } from './try.mjs';
import { bare, kitFilm, partNamed, sameRows, tryNamed, versionNamed } from './versions.mjs';

const MOST = 3; const END_S = 1.2; const LEAST_S = 3; const DUCK_DB = -12;
const r1 = (x) => Math.round(x * 10) / 10; const r2 = (x) => Math.round(x * 100) / 100;
const secondOf = (v, what) => { const n = Number(v); if (String(v).trim() === '' || !Number.isFinite(n) || n < 0) throw new Said(`${what} is a number of seconds.`); return n; };
// "old-street.m4a@26.7": the song and the second of it that comes in.
const songAsked = (v) => { if (typeof v !== 'string') throw new Said('Say which song: --with old-street.m4a'); const m = /^(.+)@(\d+(?:\.\d+)?)$/.exec(v.trim()); return m ? { name: m[1].trim(), at: Number(m[2]) } : { name: v.trim(), at: null }; };

export async function auditionIn(dir, { store, project, part: given, songs, on = null, asked = null, from = null, encoder = 'auto' }) {
  if (!songs?.length || songs.length > MOST) throw new Said(`Say one to ${MOST} songs: --with old-street.m4a --with paper-boats.m4a. cut0://song/${encodeURIComponent(project)}?for=<part> lays every song of the film under a part and says what is for it and against it.`);
  const film = kitFilm(dir, { store, project }); const part = partNamed(film, given); const start = versionNamed(film, part, from); const text = bare(start.text()); const { rows } = parseEditTableTsv(text); const { fps } = film; const clipOf = clipOfRow(store, project, film.root); const enter = on === null ? 0 : secondOf(on, '--on');
  const reader = createGraphDoor({ store }).reader(); const scene = await readScene({ store, project, rows, fps, clipOf: (r) => clipOf(r.file, r.media), reader }); if (enter > scene.seconds - LEAST_S) throw new Said(`${part} is ${r1(scene.seconds)} s long, so a song that comes in at ${r1(enter)} s is hardly heard. Name an earlier second.`);
  const know = knowledge(store, project, filesIn(store, project, dir), { reader }); const ears = createSongEars({ store }); const all = ears.songs(project, reader); const songAt = ears.songOf(project, reader);
  const laid = []; for (const { name, at } of songs.map(songAsked)) {
    const { song, problem } = know.song(name); if (problem) throw new Said(problem); if (laid.some((x) => x.song.media === song.media && x.at === at)) throw new Said(`${song.name} is named twice. To hear it from two of its seconds, say both: --with "${song.name}@12" --with "${song.name}@40".`);
    const its = all.find((s) => s.ref === song.media); const of = its ? await ears.of(project, its, reader) : null; if (at === null && !of?.cutter) throw new Said(`Where the full band comes in ${song.name} is not known${of?.why ? `: ${of.why}` : ''}. Read cut0://song/${encodeURIComponent(project)}/${song.media} first, or say the second: --with "${song.name}@26.7".`);
    if (at !== null && at > song.seconds - LEAST_S) throw new Said(`${song.name} is ${r1(song.seconds)} s long: it cannot come in at ${at} s of it.`); const best = of?.cutter ? layUnder(scene, { ...of, off: 0 }, { enter, from: at }) : null; const hit = of?.cutter?.full_hits.some((h) => Math.abs(h.at_s - (best?.song_s ?? at)) < 0.15) ?? false;
    laid.push({ song, at, song_s: at ?? best.song_s, hit, best });
  }
  // As loud as the quietest of them where it plays, so that none is taken for being louder. A song is only ever turned down for it.
  const end = Math.max(...rows.filter((r) => ['pic', 'gap', 'title'].includes(r.kind)).map((r) => r.rec_out)); const first = Math.round(enter * fps); for (const x of laid) { x.frames = Math.min(end - first, Math.floor((x.song.seconds - x.song_s) * fps)); x.lufs = loudOver(x.song, x.song_s, x.song_s + x.frames / fps); }
  const quiet = laid.every((x) => x.lufs !== null) ? Math.min(...laid.map((x) => x.lufs)) : null; const others = rows.filter((r) => !(r.kind === 'snd' && (r.role === 'music' || all.some((s) => s.ref === (songAt(r.file, r.media, { whole: true }) ?? clipOf(r.file, r.media)))))); const taken = new Set(others.map((r) => r.row)); let n = 1; while (taken.has(`A${n}`)) n++; const lanes = others.map((r) => Number(r.lane) || 0);
  const voices = scene.voices.map((v) => { const c = know.files.find((f) => f.asset.id === v.of.asset); const clip = c ? know.clip(c.clip.file).clip : null; const lufs = clip ? loudOver(clip, v.of.from_s, v.of.to_s) : null; return { said: [v.from_s * fps, v.to_s * fps], lufs: lufs === null ? null : lufs + v.of.db }; });
  const tsv = (list) => `${[EDIT_TABLE_COLUMNS.join('\t'), ...list.map((r) => EDIT_TABLE_COLUMNS.map((c) => r[c] ?? '').join('\t'))].join('\n')}\n`; const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-audition-')); const versions = [];
  // A version and its reason go through the door, which names no file: the song goes by its id there, and the page of the owner says its name (film-cut.mjs).
  const short = (id) => { let n = 5; while (all.some((s) => s.ref !== id && s.ref.startsWith(id.slice(0, n)))) n++; return `Song ${id.slice(1, n)}`; };
  try {
    for (const x of laid) {
      const down = quiet === null ? 0 : Math.min(0, r1(quiet - x.lufs)); const span = [{ song: x.song, from: x.song_s, to: x.song_s + x.frames / fps, at: enter }];
      // A voice whose loudness is not known has the song 12 dB down under it.
      const heard = voices.map((v) => ({ ...v, lufs: v.lufs ?? (loudOver(x.song, x.song_s, x.song_s + x.frames / fps) ?? -20) + down + DUCK_DB + 10 })); const marks = songMarks({ voices: heard, own: [], spans: span, level_db: down, fps }); const last = first + x.frames;
      const stops = last < end || x.best?.for.some((w) => w.startsWith('it can stop where')); const row = { kind: 'snd', row: `A${n}`, media: x.song.media, file: path.relative(film.root, path.join(know.root, x.song.file)), src_in: r4(x.song_s), src_out: r4(x.song_s + x.frames / fps), rec_in: first, rec_out: last, lane: Math.min(0, ...lanes) - 1, level_db: down, keys: keysOf(marks, fps, [first, last]), fade_in: 0, fade_out: stops ? 0 : Math.min(x.frames, Math.round(END_S * fps)), role: 'music' };
      const list = path.join(work, 'list.tsv'); const body = tsv([...others, row]); fs.writeFileSync(list, body); const ducked = marks.length > 0;
      const its = `${short(x.song.media)} from ${clock(x.song_s)}`; let name = its; const there = tryNamed(film, part, name); if (there && !sameRows(fs.readFileSync(there.list, 'utf8'), body)) for (let i = 2; tryNamed(film, part, name); i++) name = `${its} ${i}`;
      const why = `Song ${x.song.media} comes in at ${clock(enter)} ${x.hit ? 'on its full band' : 'there'}, from ${clock(x.song_s)} of the song on${ducked ? ', and goes down while somebody speaks' : ''}.`;
      const out = tryNamed(film, part, name) ? { file: film.rel(tryNamed(film, part, name).file), preview: { path: tryNamed(film, part, name).movie } } : await tryPart(dir, { part, name, why, asked, from, list, encoder, store, project });
      versions.push({ name, song: x.song.media, song_file: x.song.file, file: out.file, movie: film.rel(out.preview.path), enters_s: r2(first / fps), song_s: r2(x.song_s), on_full_hit: x.hit, level_db: down, ducked, over_at_s: r2(last / fps), ...(x.best ? { for: x.best.for, against: x.best.against } : {}) });
    }
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
  const lines = versions.map((v) => `  "${v.name}", ${v.song_file}: in at ${clock(v.enters_s)} with second ${v.song_s} of the song${v.on_full_hit ? ', its full band' : ''}${v.level_db ? `, ${Math.abs(v.level_db)} dB down to be as loud as the others` : ''}${v.ducked ? ', down under what is spoken' : ''}.${v.against?.length ? ` Against it: ${v.against.join('; ')}.` : ''}\n    ${v.movie}`);
  return { part, from: start.name, enters_s: enter, spoken: scene.talk, versions, line: [`${part} is there with ${versions.length === 1 ? 'one song' : `${versions.length} songs`}, beside the one it came from. The film stands as it was.`, ...lines, 'They play them side by side and choose. What they choose, this puts into the next cut: cut0 kit next. Do not choose for them, and say that cut0 does not know what a song feels like.'].join('\n') };
}
