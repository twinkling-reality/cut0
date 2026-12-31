// The songs of a followed folder, found and measured (film-songs.mjs says what is kept of them). Looked for each time the folder is looked
// at: in the music folder its cut0.project.json names, and in folders called songs, song, music or soundtrack, right in the folder that is
// followed or in the one the film is made in. Besides those, a file that a cut's list names as music, and one that somebody asks for by its path.
// Files are opened for reading only, no link is followed, and one that iCloud keeps is not fetched.
//
// They are measured one after another behind the gate for heavy work, as cut0's own work that goes last, the one asked for first.
//
//   look(root, project, { at, fmt })    what lies in its folders of songs now
//   named(project, root, at, text)      a list of a cut was read: the music it names
//   take(project, name)                 a file somebody names by its path: read in now
//   ask(project, media)                 { why, about_s } of one that is not measured yet, which goes to the front of the line
import fs from 'node:fs';
import path from 'node:path';
import { parseEditTableTsv } from '../edit-table-parse.mjs';
import { isMusicRow } from '../edit-table.mjs';
import { SONG_FILE, SONG_FOLDERS, SONG_MEASURED, filmSongs, foldersOf, placeNamed, songFiles, songsMeasured } from '../film-songs.mjs';
import { openGate } from '../heavy/gate.mjs';
import { beatsHeard, partsHeard, tempoHeard } from '../ingest/common.mjs';
import { MUSIC_MAX_S } from '../extract.mjs';
import { AUDIO_EXT, contentId, inside, inspect, isNoDecoderError, jobSignalNow, soundInfoOf, withJobSignal, withQos } from '../media.mjs';
import { extractorActor, Refusal } from '../refusal.mjs';

const ACTOR = extractorActor('film-songs', 'cut0 songs of a work folder', '1');
const DEEP = 3; const MOST = 300; const AGAIN_MS = 600000;
// How long one takes, before one was measured here: a share of its length, and what the programs take to start.
const SHARE = 0.03; const START_S = 2;
const isAudio = (name) => AUDIO_EXT.has(path.extname(name).toLowerCase());
const stateOf = (file) => { try { const st = fs.lstatSync(file); return st.isFile() ? { size: st.size, mtime: Math.floor(st.mtimeMs), away: st.size > 0 && st.blocks === 0 } : null; } catch { return null; } };
const plainWhy = (e) => (e?.why === 'gone' ? 'it is not there any more' : ['denied', 'closed'].includes(e?.why) ? 'cut0 may not read it' : 'it is no sound file that can be read');

export function createWorkFolderSongs({ store, extractor = null, heavy = openGate, settleMs = 250, log = () => {}, now = Date.now, changed = () => {} }) {
  const taking = new Map(); const line = []; const failed = new Map(); let going = null; let busy = null; let stopped = false; const stopping = new AbortController();
  const keep = (project, name, value) => store.observe(store.startRun(ACTOR, project, { params: { song: name } }), [{ name, value, class: 'N' }]);
  const knownAt = (project) => new Map(songFiles(store, project).map((f) => [f.path, f]));

  // ---------- finding them ----------

  function listed(dir, deep = DEEP, out = []) {
    let names; try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
    for (const e of names) { if (e.name.startsWith('.') || out.length >= MOST) continue; if (e.isDirectory() && deep > 1) listed(path.join(dir, e.name), deep - 1, out); else if (e.isFile() && isAudio(e.name)) out.push(path.join(dir, e.name)); }
    return out;
  }
  // Its folders of songs, each as it really lies: one that a link leads out of the folder is none.
  function foldersIn(root, at, fmt) {
    const out = new Set(); const add = (dir) => { try { const real = fs.realpathSync.native(dir); if (real !== root && inside(real, [root]) && fs.statSync(real).isDirectory()) out.add(real); } catch { /* not there */ } };
    if (typeof fmt?.music_dir === 'string' && fmt.music_dir.trim()) add(path.resolve(at, fmt.music_dir));
    for (const dir of new Set([root, at])) { let names = []; try { names = fs.readdirSync(dir); } catch { /* gone */ } for (const n of names) if (SONG_FOLDERS.includes(n.toLowerCase())) add(path.join(dir, n)); }
    return [...out].filter((d) => ![...out].some((o) => o !== d && inside(d, [o])));
  }
  function look(root, project, { at = root, fmt = null } = {}) {
    if (stopped) return; const known = knownAt(project); const here = new Set();
    for (const dir of foldersIn(root, at, fmt)) for (const file of listed(dir)) { here.add(file); see(project, root, file, known.get(file)); }
    for (const f of known.values()) if (f.root === root && !here.has(f.path)) { if (f.named && stateOf(f.path)) see(project, root, f.path, f); else { const { path: _, ...was } = f; keep(project, SONG_FILE, { ...was, gone: true }); changed(); } }
    lineUp(project);
  }
  function see(project, root, file, was, more = {}) {
    const is = stateOf(file); if (!is || (was && was.size === is.size && was.mtime === is.mtime && !!was.away === is.away)) return null;
    // One that was saved this instant may still be half there: it is read on the next look.
    if (now() - is.mtime < settleMs && !more.at_once) return null; return takeIn(project, root, file, is, { named: more.named ?? was?.named });
  }
  function takeIn(project, root, file, is, { named }) {
    const key = `${project}\0${file}`; if (taking.has(key)) return taking.get(key);
    const doing = (async () => {
      const about = { root, file: path.relative(root, file), size: is.size, mtime: is.mtime, ...(named ? { named: true } : {}) }; let value;
      if (is.away) value = { ...about, away: true, broken: 'iCloud keeps it, and cut0 fetches nothing: download it in the Finder' };
      else try {
        const { id, info } = await heavy.run({ kind: 'reading in a song', back: true, small: true, place: false }, async () => { const { id: media } = await contentId(file); return { id: media, info: await inspect(file, 'song', { id: media }) }; });
        value = info.type === 'audio' && info.duration > 0 && info.sound ? { ...about, media: id, seconds: info.duration, sound: info.sound } : { ...about, broken: 'it is no sound file that can be read' };
      } catch (e) { if (e?.missing || e?.broken || e?.name === 'AbortError' || !(e instanceof Refusal || e?.code)) { log(`a song could not be looked at: ${String(e?.message ?? e).split('\n')[0].slice(0, 160)}`); return; } value = { ...about, broken: plainWhy(e) }; }
      const after = stateOf(file); if (stopped || !after || after.size !== is.size || after.mtime !== is.mtime || !foldersOf(store, project).includes(root)) return; // changed while it was read: the next look
      keep(project, SONG_FILE, value); changed(); lineUp(project);
    })().catch((e) => log(`a song could not be read in: ${String(e?.message ?? e).slice(0, 160)}`)).finally(() => taking.delete(key));
    taking.set(key, doing); return doing;
  }
  const rootFor = (project, file) => foldersOf(store, project).filter((r) => inside(file, [r])).sort((a, b) => b.length - a.length)[0];
  // A file by its path, as it really lies, where it is one of sound in a followed folder of the film.
  function fileAt(project, name) {
    for (const file of placeNamed(store, project, name).files ?? []) { if (!isAudio(file) || !stateOf(file)) continue; const root = rootFor(project, file); try { if (fs.realpathSync.native(file).normalize('NFC').toLowerCase() === file.normalize('NFC').toLowerCase()) return { root, file: fs.realpathSync.native(file) }; } catch { /* gone */ } } return null;
  }
  // As one is named: read in if it was not. Says whether there is one.
  function want(project, name) { const at = fileAt(project, name); if (!at) return null; const was = knownAt(project).get(at.file); return { ...at, coming: see(project, at.root, at.file, was, { named: true, at_once: true }) }; }
  async function take(project, name) { const got = want(project, name); if (!got) return null; await got.coming; return got.file; }
  function named(project, root, at, text) {
    if (stopped || !/\tmusic\b/i.test(text)) return; let rows; try { ({ rows } = parseEditTableTsv(text)); } catch { return; } const clips = store.db.prepare('SELECT 1 FROM asset_paths WHERE project = ? AND path = ? LIMIT 1');
    for (const file of new Set(rows.filter((r) => r.kind === 'snd' && isMusicRow(r) && r.file && isAudio(r.file)).map((r) => path.resolve(at, r.file)))) if (inside(file, [root]) && !clips.get(project, file)) want(project, file);
  }

  // ---------- measuring them ----------

  const keyOf = (x) => `${x.project}\0${x.media}`;
  function lineUp(project) {
    if (stopped || !extractor) return; const done = songsMeasured(store, project);
    for (const s of filmSongs(store, project)) { const x = { project, media: s.media, seconds: s.seconds }; if (!done.has(s.media) && !line.some((y) => keyOf(y) === keyOf(x)) && !(busy && keyOf(busy) === keyOf(x)) && !(now() - failed.get(keyOf(x)) < AGAIN_MS)) line.push(x); }
    if (line.length && !going) going = goOn().finally(() => { going = null; });
  }
  async function goOn() {
    while (line.length && !stopped) {
      busy = { ...line.shift(), since: now() }; const s = filmSongs(store, busy.project).find((x) => x.media === busy.media);
      if (s) try { const turn = busy; await heavy.run({ kind: 'listening to a song', back: true, yields: true, film: busy.project, signal: stopping.signal }, () => withJobSignal(AbortSignal.any([stopping.signal, jobSignalNow()].filter(Boolean)), () => withQos('background', () => { turn.since = now(); turn.runs = true; return measure(turn.project, s); }))); } catch (e) {
        if (e?.over?.why === 'turn' && !stopped) line.push({ project: busy.project, media: busy.media, seconds: busy.seconds }); else if (!stopped) { failed.set(keyOf(busy), now()); log(`a song could not be measured: ${String(e?.message ?? e).split('\n')[0].slice(0, 160)}`); }
      }
      busy = null;
    }
  }
  async function measure(project, s) {
    const began = now(); const file = s.files.find((f) => stateOf(f)); if (!file) return; const is = stateOf(file); const about = { media: s.media, seconds: s.seconds }; const no = (why) => { keep(project, SONG_MEASURED, { ...about, failed: why }); changed(); };
    if (s.seconds > MUSIC_MAX_S) return no(`it is longer than ${MUSIC_MAX_S / 60} minutes, so it is taken for a recording and not measured as a song`);
    const { index: stream } = await soundInfoOf({ type: 'audio', path: file, sound: s.sound }); if (stream === null) return no('its sound cannot be read'); const key = `song-${s.media}`; const wavKey = `${key}-16k`; let got;
    try {
      const music = await extractor.music(file, { key, stream }); const loud = await extractor.loudness(file, { duration: s.seconds, key, stream }); const { windows } = await extractor.sound(await extractor.wav(file, wavKey, { stream }));
      // A Mac that cannot tell where its voice is has the rest all the same.
      const heard = await extractor.songHeard(file, { key, stream, sourceRate: s.sound?.rate }).then(({ muted: _, ...h }) => h, (e) => { if (e?.name === 'AbortError') throw e; log(`where the voice of a song is could not be measured: ${String(e?.message ?? e).split('\n')[0].slice(0, 160)}`); return null; });
      got = { music, loud, windows, heard };
    } catch (e) { if (isNoDecoderError(e)) return no('its sound cannot be read'); throw e; } finally { await extractor.dropWav(wavKey); }
    // Another file lies there by now: it is read in anew, and measured then.
    const after = stateOf(file); if (stopped || !after || after.size !== is.size || after.mtime !== is.mtime) return; const at = (o) => ({ name: o.name, in_s: null, out_s: null, value: o.value });
    const { integrated, lra, true_peak: peak, integrated_blocks: blocks, momentary } = got.loud; const end = (t) => Math.min(t, s.seconds);
    keep(project, SONG_MEASURED, { ...about, took_s: Math.round((now() - began) / 100) / 10, heard: got.heard, observations: [
      at(tempoHeard(got.music)), at({ name: 'music.beats', value: beatsHeard(got.music) }), ...partsHeard(got.music).filter((x) => x.t < s.seconds).map((x) => ({ name: x.name, in_s: x.t, out_s: end(x.t_end ?? x.t), value: x.value })),
      at({ name: 'sound.windows', value: { windows: got.windows } }), at({ name: 'loudness.summary', value: { integrated, lra, true_peak: peak, integrated_blocks: blocks, unit: 'LUFS' } }), at({ name: 'loudness.momentary', value: { ...momentary, unit: 'LUFS' } }),
    ] }); changed();
  }
  // How long a song takes here: as those before it did, else roughly by its length.
  function lasts(project, seconds) { const was = [...songsMeasured(store, project).values()].filter((x) => x.took_s > 0 && x.seconds > 0).slice(-5); return was.length ? (was.reduce((a, x) => a + x.took_s, 0) / was.reduce((a, x) => a + x.seconds, 0)) * seconds : START_S + SHARE * seconds; }
  function ask(project, media) {
    const s = filmSongs(store, project).find((x) => x.media === media); if (!s) return null; const key = keyOf({ project, media }); const done = songsMeasured(store, project).get(media); if (done?.failed) return { why: done.failed };
    if (!(busy && keyOf(busy) === key)) {
      const k = line.findIndex((x) => keyOf(x) === key); if (k < 0 && (!extractor || now() - failed.get(key) < AGAIN_MS)) return { why: extractor ? 'cut0 could not measure it, and tries again in some minutes' : 'cut0 has not measured it yet' };
      const [x] = k < 0 ? [{ project, media, seconds: s.seconds }] : line.splice(k, 1); line.unshift(x); if (!going) going = goOn().finally(() => { going = null; });
    }
    const before = busy && keyOf(busy) !== key ? Math.max(1, lasts(busy.project, busy.seconds) - (busy.runs ? (now() - busy.since) / 1000 : 0)) : 0; const own = Math.max(1, lasts(project, s.seconds) - (busy && !before && busy.runs ? (now() - busy.since) / 1000 : 0));
    return { why: `cut0 ${before ? 'measures it next' : 'is measuring it now'}`, about_s: Math.ceil(before + own) };
  }
  // The songs that wait, each with how long it takes until it is measured.
  function waits(project) { const out = new Map(); let t = 0; for (const x of [...(busy ? [busy] : []), ...line]) { t += Math.max(1, lasts(x.project, x.seconds) - (x.runs ? (now() - x.since) / 1000 : 0)); if (x.project === project) out.set(x.media, Math.ceil(t)); } return out; }
  return {
    look, named, take, want, ask, waits, failedLately: (project, media) => now() - failed.get(keyOf({ project, media })) < AGAIN_MS,
    idle: async () => { while (taking.size || going) await Promise.all([...taking.values(), going]); },
    async stop() { stopped = true; line.length = 0; stopping.abort(); await Promise.allSettled([...taking.values(), going]); },
  };
}
