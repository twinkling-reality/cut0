// The songs of a film, and those of pages that were listened to, as a cutter needs them (song-cutter.mjs): what was heard of each is
// kept once as numbers, `music.heard` of a file and `listen.song` of a page, and the map is worked out from them each time it is
// asked for. A song new to the film is heard with the rest of its music (ingest/handlers/audio.mjs), one from before when it is first asked for.
//
// A song that lies in the film's work folder is no clip of it: what is known of that one is kept by film-songs.mjs, and told the same way.
//
//   hearSong(...)            hear one file now and keep it: for whoever stands behind the gate for heavy work already
//   createSongEars(...)      { of, hear, songs, list, find, songOf }: what is known, what is still to be heard, and every song there is
//
// Nobody waits for a song to be heard: whoever asks for one that is not is told how long it takes, and it is heard next.
import { filmSongs, foldersOf, heardOf, nameInFilm, namedSongs, placeNamed, songFiles, songMeasured, songsMeasured, soundsAlike, LEAST_S } from './film-songs.mjs';
import { biggestOf, mapOfSong, songClips, SURE_ENOUGH } from './song-maps.mjs';
import { cutterMap, laterBy } from './song-cutter.mjs';
import { countsOf } from './song-for-scene.mjs';
import { extractorActor, Refusal } from './refusal.mjs';
import { mutedBy, underHold } from './holds.mjs';
import { openGate } from './heavy/gate.mjs';
import { padOf, soundInfoOf, withQos } from './media.mjs';

const HEARD = 'music.heard'; const PAGE = 'listen.song';
const ACTOR = extractorActor('song-ear', 'cut0-voice song: AUSoundIsolation, SoundAnalysis', '1');
const AGAIN_MS = 600000;
const same = (a, b) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
const heldParts = (hold) => (Array.isArray(hold) ? hold : []);

export async function hearSong({ store, extractor }, { asset, project, file, stream, sourceRate, key }) {
  const hold = store.heldOf(asset.id); if (hold === true) return null; const held = heldParts(hold);
  const { muted, ...value } = await extractor.songHeard(file, { key, stream, mute: held, pad: padOf({ ...asset, path: file }, file), sourceRate });
  // Held back while it was being heard: nothing of it is kept.
  if (!same(heldParts(store.heldOf(asset.id)), held) || store.heldOf(asset.id) === true) return null;
  const run = store.startRun(ACTOR, project, { asset: asset.id, params: { muted, held } }); store.observe(run, [{ name: HEARD, value }]); return value;
}

export function createSongEars({ store, extractor = null, sourceOf = () => null, heavy = openGate, log = () => {}, found = null }) {
  const muted = mutedBy(store); const waiting = new Map(); const failed = new Map(); const alike = new WeakMap();
  const newest = store.db.prepare('SELECT id, run, value FROM observations WHERE project = ? AND asset = ? AND name = ? ORDER BY event DESC LIMIT 1');
  const pages = store.db.prepare(`SELECT id, run, value FROM observations WHERE project = ? AND name = '${PAGE}' ORDER BY event DESC`);
  // What was heard of a file, for this reader: undefined where it is still to be heard.
  function known(project, id, reader) {
    const row = newest.get(project, id, HEARD); const hold = store.heldOf(id); if (!row || !same(store.getRun(row.run)?.params?.held, heldParts(hold))) return undefined;
    const value = JSON.parse(row.value); return reader.owner ? value : underHold({ name: HEARD, run: row.run, value }, hold, muted)?.value ?? null;
  }
  function hear(project, id) {
    if (!extractor) return Promise.resolve(undefined); const key = `${project}\0${id}`; const bad = failed.get(key); if (bad && Date.now() - bad < AGAIN_MS) return Promise.resolve(undefined);
    if (!waiting.has(key)) waiting.set(key, heavy.run({ kind: 'listening to a song', now: true }, () => withQos('owner', async () => {
      const asset = store.getAsset(id); const file = sourceOf(project, id); if (!asset || !file) throw new Error('its file is not there'); const { index, undecodable } = await soundInfoOf({ ...asset, path: file }); if (index === null) throw new Error(undecodable ? 'its sound cannot be read' : 'it has no sound');
      return hearSong({ store, extractor }, { asset, project, file, stream: index, sourceRate: asset.sound?.rate, key: `${id}-ear` });
    })).catch((e) => { failed.set(key, Date.now()); log(`a song could not be listened to for where its voice is: ${String(e?.message ?? e).split('\n')[0].slice(0, 160)}`); return undefined; }).finally(() => waiting.delete(key)));
    return waiting.get(key);
  }

  const pageList = (project) => pages.all(project).map((r) => { const { heard, ...about } = JSON.parse(r.value); return { ref: r.id, name: about.label, page: about, heard }; });
  // Every song a cut could use: { ref, name, files, file?, seconds, clip?, page? }. file: what it is called in the film's work folder, for
  // the kit in that folder alone: no answer through the door has it (docs/explanation/security.md).
  function songs(project, reader) {
    const one = (ref, seconds, files, more) => { const file = files.map((f) => nameInFilm(store, project, f)).find(Boolean); return { ref, name: (file ?? files[0] ?? ref).split('/').pop(), files, ...(file ? { file } : {}), seconds, ...more }; };
    return [...songClips(store, project, reader).map((a) => one(a.id, Number(a.duration) || 0, store.assetPaths(a.id, project).map((p) => p.path).filter((p) => p.startsWith('/')), { clip: true, no_song: a.no_song })), ...filmSongs(store, project).map((s) => one(s.media, s.seconds, s.files, {})), ...pageList(project)];
  }
  // How one that is not measured stands: { why, about_s? }, and ask: whether it is to be measured next.
  function waits(project, s, { ask = false } = {}) {
    if (s.clip) { if (ask) hear(project, s.ref); const key = `${project}\0${s.ref}`; return waiting.has(key) ? { why: 'cut0 is listening to it now', about_s: Math.ceil(2 + s.seconds * 0.02) } : { why: failed.has(key) ? 'cut0 could not listen to it' : 'cut0 has not listened to it yet' }; }
    return (ask ? found?.ask(project, s.ref) : null) ?? { why: songMeasured(store, project, s.ref)?.failed ?? 'cut0 has not measured it yet' };
  }
  // What tells a measured song apart from the others: its tempo and how much of it is sung. What a file has is worked out once.
  const facts = new WeakMap();
  function countsIn(project, s, had) {
    if (store.heldOf(s.ref)) return null; const by = facts.get(store) ?? new Map(); facts.set(store, by); const key = `${project} ${s.ref}`;
    if (!by.has(key)) { const all = heardOf(store, project, s.ref); const bpm = all.filter((o) => o.name === 'music.tempo').at(-1)?.value?.bpm ?? null; const heard = s.clip ? had : songMeasured(store, project, s.ref)?.heard; by.set(key, { ...countsOf({ map: { bpm }, heard, cutter: heard ? cutterMap(heard) : null }) }); }
    return by.get(key);
  }
  // The same for who asks what songs there are: those that can be one, each with whether it is measured, what could not be read, and where
  // songs are to lie: { songs: [{ ...song, measured, why?, about_s?, also?, same_sound_as? }], short, unread: [{ file, why }], folders }.
  function list(project, reader) {
    const all = songs(project, reader).filter((s) => s.page || (s.seconds >= LEAST_S && !s.no_song)); const done = songsMeasured(store, project); const soon = found?.waits(project) ?? new Map(); const heard = new Map();
    const out = all.map((s) => {
      if (s.page) return { ...s, measured: true }; const also = s.files.map((f) => nameInFilm(store, project, f)).filter((f) => f && f !== s.file); const had = s.clip ? known(project, s.ref, reader) : done.get(s.ref);
      if (had && !had.failed) { heard.set(s.ref, s.clip ? had : null); return { ...s, also, measured: true, counts: countsIn(project, s, had) }; } const about_s = soon.get(s.ref); return { ...s, also, measured: false, ...(about_s ? { why: 'cut0 is still measuring', about_s } : waits(project, s)) };
    });
    // Two that are measured and as long as each other are held against each other once, and that is kept with the files they are.
    const of = (id) => heard.get(id) ?? songMeasured(store, project, id)?.heard; const pairs = alike.get(store) ?? new Map(); alike.set(store, pairs); const can = out.filter((s) => s.measured && !s.page && !store.heldOf(s.ref));
    for (const [i, a] of can.entries()) { const twin = can.slice(0, i).find((b) => { if (Math.abs(a.seconds - b.seconds) > 1) return false; const key = `${a.ref} ${b.ref}`; if (!pairs.has(key)) pairs.set(key, soundsAlike(of(a.ref), of(b.ref))); return pairs.get(key); }); if (twin) a.same_sound_as = twin; }
    const files = songFiles(store, project); return { songs: out, short: files.filter((f) => !f.broken && f.seconds < LEAST_S).length, unread: files.filter((f) => f.broken).map((f) => ({ file: nameInFilm(store, project, f.path), why: f.broken })), followed: foldersOf(store, project).length > 0 };
  }

  function hits(project, ref, reader) { const all = songs(project, reader); const own = all.filter((s) => s.ref === ref); const files = all.filter((s) => !s.page); const by = own.length ? own : namedSongs(store, project, files, ref); return { all, by: by.length ? by : all.filter((s) => s.page && s.name.toLowerCase() === String(ref).toLowerCase()) }; }
  function find(project, ref, reader) {
    // Neither says a file's name, not even the one that was asked for: which file is which is said in the film's folder.
    const { all, by } = hits(project, ref, reader); if (by.length === 1) return by[0]; const WHICH = 'cut0 kit song . --names, in the folder of the film, says each song with its id and its file.';
    if (by.length) throw new Refusal({ field: 'song', fix: `that is the name of ${by.length} songs. Say which by its id: ${by.map((s) => s.ref).join(', ')}. ${WHICH}` }, 409);
    throw new Refusal({ field: 'song', fix: `${project} has no song of that name or id. ${all.some((s) => s.page || s.seconds >= LEAST_S) ? WHICH : 'It has no songs yet: cut0://song/<project> says where to put them.'}` }, 404);
  }
  // The same, for a name that may be the path of a file nobody asked for before: it is read in first.
  async function reach(project, ref, reader) {
    if (!hits(project, ref, reader).by.length && /[/\\]|\.[a-z0-9]{2,5}$/i.test(ref)) {
      if (placeNamed(store, project, ref).outside) throw new Refusal({ field: 'song', fix: 'that file lies in none of the work folders of this film, so cut0 does not open it. Put the song into the folder songs of the work folder.' }, 403);
      await found?.take(project, ref);
    }
    return find(project, ref, reader);
  }
  // Which song a row of a cut plays, by its file and then by its media, or null. A file of music that was not read in yet is, and has no id until then.
  function songOf(project, reader) {
    const all = songs(project, reader).filter((s) => !s.page);
    return (file, media, { music = false, whole = false } = {}) => {
      if (file) { const by = namedSongs(store, project, all, file); const exact = by.length === 1 && (!whole || by[0].files.some((f) => placeNamed(store, project, file).files?.some((x) => x.toLowerCase() === f.toLowerCase()))); if (exact) return by[0].ref; }
      if (whole) return null; const own = all.find((s) => s.ref === media); if (own) return own.ref; return music && file && found?.want(project, file)?.coming ? `new:${file}` : null;
    };
  }

  // One song: { ref, name, file?, page?, heard, map } with map null and why where it is not known (yet), and about_s: how long that takes.
  async function of(project, ref, reader, { ask = true } = {}) {
    const s = typeof ref === 'object' ? ref : await reach(project, ref, reader); if (s.page) return { ...s, cutter: laterBy(cutterMap(s.heard, { whole: false }), s.page.from_s ?? 0) };
    const heard = s.clip ? known(project, s.ref, reader) : songMeasured(store, project, s.ref)?.heard ?? undefined; const map = mapOfSong(store, project, s.ref, reader);
    if (!heard) { const { why, about_s } = heard === null ? { why: 'part of it is held back, and it was not listened to since' } : waits(project, s, { ask }); return { ...s, map, cutter: null, why, ...(about_s ? { still_to_hear: true, about_s } : {}) }; }
    const m = map; const sure = (x) => x.confidence === null || x.confidence === undefined || x.confidence >= SURE_ENOUGH; const hold = reader.owner ? [] : heldParts(store.heldOf(s.ref));
    const biggest = hold.length ? biggestOf(m.sections, m.hits.map((h) => ({ t: h.at_s, rise_db: h.rise_db })), null) : m.biggest;
    const cutter = cutterMap(heard, {
      marks: m.hits.filter(sure), endings: m.phrase_ends.filter((p) => p.kind === 'decay' && sure(p)), edges: m.sections.filter(sure).map((x) => x.from_s), biggest,
      ...(hold.length ? {} : { beats: m.beats }), given: m.vocal_entries.filter((v) => v.source !== 'sound.windows' && v.to_s > v.from_s).map((v) => [v.from_s, v.to_s]),
    });
    return { ...s, map, heard, cutter, bars: m.downbeats, ...(hold.length ? { held_back: hold } : {}) };
  }
  return { of, hear, find, reach, songs, list, songOf, known };
}
