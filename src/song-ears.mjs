// The songs of a film, and those of pages that were listened to, as a cutter needs them (song-cutter.mjs): what was heard of each is
// kept once as numbers, `music.heard` of a file and `listen.song` of a page, and the map is worked out from them each time it is
// asked for. A song new to the film is heard with the rest of its music (ingest/handlers/audio.mjs), one from before when it is first asked for.
//
//   hearSong(...)            hear one file now and keep it: for whoever stands behind the gate for heavy work already
//   createSongEars(...)      { of, hear, songs }: what is known, what is still to be heard, and every song there is
import { biggestOf, projectSongMaps, SURE_ENOUGH } from './song-maps.mjs';
import { cutterMap, laterBy } from './song-cutter.mjs';
import { extractorActor, Refusal } from './refusal.mjs';
import { mutedBy, underHold } from './holds.mjs';
import { openGate } from './heavy/gate.mjs';
import { padOf, soundInfoOf, withQos } from './media.mjs';

const HEARD = 'music.heard'; const PAGE = 'listen.song';
const ACTOR = extractorActor('song-ear', 'cut0-voice song: AUSoundIsolation, SoundAnalysis', '1');
const WAIT_MS = 9000; const AGAIN_MS = 600000;
const same = (a, b) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
const heldParts = (hold) => (Array.isArray(hold) ? hold : []);

export async function hearSong({ store, extractor }, { asset, project, file, stream, sourceRate, key }) {
  const hold = store.heldOf(asset.id); if (hold === true) return null; const held = heldParts(hold);
  const { muted, ...value } = await extractor.songHeard(file, { key, stream, mute: held, pad: padOf({ ...asset, path: file }, file), sourceRate });
  // Held back while it was being heard: nothing of it is kept.
  if (!same(heldParts(store.heldOf(asset.id)), held) || store.heldOf(asset.id) === true) return null;
  const run = store.startRun(ACTOR, project, { asset: asset.id, params: { muted, held } }); store.observe(run, [{ name: HEARD, value }]); return value;
}

export function createSongEars({ store, extractor = null, sourceOf = () => null, heavy = openGate, log = () => {}, waitMs = WAIT_MS }) {
  const muted = mutedBy(store); const waiting = new Map(); const failed = new Map();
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

  // A file's name is for finding it alone: it is told to no agent (docs/explanation/security.md).
  const nameOf = (project, id) => { const p = store.assetPaths(id, project)[0]?.path ?? ''; return p.split('/').pop() || id; };
  const pageList = (project) => pages.all(project).map((r) => { const { heard, ...about } = JSON.parse(r.value); return { ref: r.id, name: about.label, page: about, heard }; });
  // Every song a cut could use: { ref, name, page? }.
  const songs = (project, reader) => [...projectSongMaps(store, project, {}, reader).songs.map((s) => ({ ref: s.asset, name: nameOf(project, s.asset), map: s })), ...pageList(project)];
  function find(project, ref, reader) {
    const all = songs(project, reader); const low = String(ref).toLowerCase(); const stem = (n) => n.toLowerCase().replace(/\.[a-z0-9]{2,5}$/, '');
    const hit = all.filter((s) => s.ref === ref).concat(all.filter((s) => s.ref !== ref && [s.name.toLowerCase(), stem(s.name)].includes(low))); if (hit.length) return hit[0];
    throw new Refusal({ field: 'song', fix: `there is no song ${String(ref).slice(0, 80)} in ${project}. ${all.length ? `Its songs: ${all.slice(0, 12).map((s) => `${s.ref} (${s.page ? s.name : `${s.map.duration_s} s`})`).join(', ')}.` : 'It has no songs yet, and no page was listened to for a song.'}` }, 404);
  }

  // One song: { ref, name, page?, heard, map } with map null and why where it is not known (yet). wait: whether to stay for it.
  async function of(project, ref, reader, { wait = true } = {}) {
    const s = typeof ref === 'object' ? ref : find(project, ref, reader); if (s.page) return { ...s, cutter: laterBy(cutterMap(s.heard, { whole: false }), s.page.from_s ?? 0) };
    let heard = known(project, s.ref, reader);
    if (heard === undefined) { const coming = hear(project, s.ref); if (wait) { let t = null; await Promise.race([coming, new Promise((go) => { t = setTimeout(go, waitMs); })]); clearTimeout(t); heard = known(project, s.ref, reader); } }
    const soon = waiting.has(`${project}\0${s.ref}`);
    if (!heard) return { ...s, cutter: null, why: heard === null ? 'part of it is held back, and it was not listened to since' : soon ? 'cut0 is listening to it now: read this again in half a minute' : 'cut0 could not listen to it', ...(soon ? { still_to_hear: true } : {}) };
    const m = s.map; const sure = (x) => x.confidence === null || x.confidence === undefined || x.confidence >= SURE_ENOUGH; const hold = reader.owner ? [] : heldParts(store.heldOf(s.ref));
    const biggest = hold.length ? biggestOf(m.sections, m.hits.map((h) => ({ t: h.at_s, rise_db: h.rise_db })), null) : m.biggest;
    const cutter = cutterMap(heard, {
      marks: m.hits.filter(sure), endings: m.phrase_ends.filter((p) => p.kind === 'decay' && sure(p)), edges: m.sections.filter(sure).map((x) => x.from_s), biggest,
      given: m.vocal_entries.filter((v) => v.source !== 'sound.windows' && v.to_s > v.from_s).map((v) => [v.from_s, v.to_s]),
    });
    return { ...s, heard, cutter, bars: m.downbeats, ...(hold.length ? { held_back: hold } : {}) };
  }
  return { of, hear, find, songs, known };
}
