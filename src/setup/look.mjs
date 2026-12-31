// What is in the folder an agent works in, looked at on the agent's own side by `cut0 use` (use.mjs), so
// that the person can be asked about all of it at once: where the footage is, how many clips, how long and
// how large, and how many versions are saved there. Names, sizes, lengths and what a file says about the
// camera it came from: no picture is looked at, nothing is written, and nothing leaves this Mac. cut0
// itself reads nothing here before the yes.
//
// An edit's own output is no footage, at whatever depth it lies (made.mjs tells it), and is never offered:
// a place is a folder with none in it, or one with the names in it that reading it in leaves out (leave).
// Where versions are saved the agent has worked for a while, and only what is sure counts: a clip a version
// uses, its neighbours, and what names the camera that took it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { STILL_EXT, AUDIO_EXT, VIDEO_EXT, inputOf, metaOfTags, run } from '../media.mjs';
import { listMedia, mediaType } from '../ingest/common.mjs';
import { MOST_SKIPPED } from '../scan-rules.mjs';
import { MAX_FILE_BYTES, namedPreview, readVersion, stemOf, walk } from '../work-folders/version-file.mjs';
import { nameOfList, placesOf } from '../work-folders/edit-names.mjs';
import { readEditTable } from '../work-folders/edit-rows.mjs';
import { editedAlone, madeFile, madeFolder, runOf, runsIn, spread } from './made.mjs';
import { pictureSays } from './picture.mjs';

// A picture smaller than this is an icon or a page's own.
const LEAST_STILL = 500000;
const MOST_PLACES = 3;
const MOST_FOLDERS = 60;
const MOST_MEASURED = 240;
const MOST_USES = 200;
const AT_ONCE = 8;
const MEASURE_MS = 12000;
// How many pictures of one folder are asked what took them.
const PICTURES = 24;
const MEDIA_EXT = new Set([...VIDEO_EXT, ...STILL_EXT, ...AUDIO_EXT]);

const bytesOf = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };
const under = (p, dir) => p === dir || p.startsWith(dir + path.sep);
const nameKey = (f) => path.basename(String(f)).toLowerCase().normalize('NFC');
const bare = (name) => name.slice(0, name.length - path.extname(name).length);
const isOf = (name, stem) => name === stem || (name.startsWith(stem) && /[^\p{L}\d]/u.test(name[stem.length]));
const holds = (files) => files.some((f) => f.state === 'kept');

// What the versions saved in a folder say of the files in it: { count, made (the movies and rendered
// pieces they name), uses (the clips their shots name, by name), at (folder -> the names of the version files in it) }.
function versionsIn(folder) {
  const out = { count: 0, made: new Set(), uses: new Map(), at: new Map() };
  const found = walk(folder);
  // The edit lists among them (work-folders/edit-lists.mjs), each cut once, however often it was saved.
  const rels = found.lists.map((f) => f.rel);
  const places = placesOf(rels);
  const cuts = new Set();
  for (const { file, rel } of found.lists) {
    if (bytesOf(file) > MAX_FILE_BYTES) continue;
    let raw = '';
    try { raw = fs.readFileSync(file, 'utf8'); } catch { continue; }
    const { edit } = readEditTable(raw, nameOfList({ rel, root: path.basename(folder), places }).named);
    const cut = edit && JSON.stringify(edit.shots.map((s) => [s.media, s.in, s.out]));
    if (!cut || cuts.has(cut)) continue;
    cuts.add(cut);
    out.count++;
    for (const s of edit.shots) if (s.media && !out.uses.has(nameKey(s.media))) out.uses.set(nameKey(s.media), s.media);
  }
  for (const { file } of found.json) {
    if (bytesOf(file) > MAX_FILE_BYTES) continue;
    let raw = '';
    try { raw = fs.readFileSync(file, 'utf8'); } catch { continue; }
    const v = readVersion(raw, file)?.version;
    if (!v) continue;
    out.count++;
    const dir = path.dirname(file);
    out.at.set(dir, [...(out.at.get(dir) ?? []), stemOf(file).toLowerCase()]);
    for (const name of [v.preview, ...(v.pieces ?? []).map((p) => p.file)]) {
      try { const p = name && namedPreview(folder, file, name, MEDIA_EXT); if (p) out.made.add(p); } catch { /* not there */ }
    }
    for (const s of [...v.shots, ...(v.pieces ?? []).flatMap((p) => p.shots ?? [])]) if (s.media && !out.uses.get(nameKey(s.media))?.includes(path.sep)) out.uses.set(nameKey(s.media), s.media);
  }
  return out;
}
const NO_VERSIONS = Object.freeze({ count: 0, made: new Set(), uses: new Map(), at: new Map() });

// The media under a folder as reading it in lists it: [{ file, type, bytes, use, state }]. use: what a
// version calls it, when one uses it. state: 'made' for an edit's own output, 'small' for a picture that is
// hardly one, else 'kept'. named: a folder the chat named, where only names say what was made.
async function mediaIn(folder, v, { named = false, passed = [] } = {}) {
  let list = [];
  try { list = await listMedia(folder, { passed }); } catch { return []; }
  const useOf = (f) => { const k = nameKey(f); return v.uses.get(k) ?? v.uses.get(bare(k)) ?? null; };
  const stems = new Set(list.map((file) => bare(nameKey(file))));
  const files = list.map((file) => {
    const use = useOf(file);
    const folders = path.relative(folder, path.dirname(file)).split(path.sep).filter(Boolean);
    // A movie called as the version file it lies beside is that version's.
    const beside = (v.at.get(path.dirname(file)) ?? []).some((stem) => isOf(bare(nameKey(file)), stem));
    const made = v.made.has(file) || beside || folders.some(madeFolder) || (!use && madeFile(file) && !editedAlone(file, stems));
    return { file, type: mediaType(file), bytes: bytesOf(file), use, state: made ? 'made' : 'kept' };
  });
  // Of several files of one name the largest is the clip, and the others are cut from it.
  for (const of of Map.groupBy(files.filter((f) => f.use && f.state === 'kept'), (f) => f.use).values()) {
    const clip = of.reduce((a, b) => (b.bytes > a.bytes ? b : a));
    for (const f of of) if (f !== clip) f.use = null;
  }
  if (named && !holds(files)) for (const f of files) f.state = 'kept';
  const runs = new Set(named ? [] : runsIn(files.filter((f) => f.type === 'image' && f.state === 'kept').map((f) => f.file), pictureSays));
  for (const f of files) {
    if (runs.has(f.file)) f.state = 'made';
    else if (f.state === 'kept' && f.type === 'image' && f.bytes < LEAST_STILL) f.state = 'small';
  }
  return files;
}

// What one movie or sound says: { seconds, camera, program }, or null when it could not be asked. program:
// it was written by ffmpeg, which is what an agent renders and cuts with.
async function saysOf(file, signal) {
  try {
    const { stdout } = await run('ffprobe', ['-v', 'error', ...inputOf(file), '-show_entries', 'format=duration:format_tags:stream=codec_tag_string:stream_tags=handler_name', '-of', 'json'], { timeoutMs: 8000, signal });
    const { format = {}, streams = [] } = JSON.parse(String(stdout));
    const tags = Object.fromEntries(Object.entries(format.tags ?? {}).map(([k, x]) => [k.toLowerCase(), x]));
    const { camera } = metaOfTags(tags, streams);
    const s = Number(format.duration);
    return { seconds: Number.isFinite(s) && s > 0 ? s : null, camera: !!(camera.make || camera.model || tags.originator || tags.time_reference), program: /^Lav[fc]/.test(tags.encoder ?? '') };
  } catch { return null; }
}
// Of as many as there is time for: what a version uses and some of every folder first, so that a guess for the
// rest is a fair one.
async function measure(files) {
  const list = files.filter((f) => f.state === 'kept' && f.type !== 'image');
  const by = [...Map.groupBy(list, (f) => path.dirname(f.file)).values()];
  const each = Math.max(1, Math.floor(MOST_MEASURED / 2 / Math.max(1, by.length)));
  const first = [...new Set([...spread(list.filter((f) => f.use), MOST_MEASURED / 2), ...by.flatMap((of) => spread(of, each))])];
  const had = new Set(first);
  const of = [...first, ...spread(list.filter((f) => !had.has(f)), Math.max(0, MOST_MEASURED - first.length))].slice(0, MOST_MEASURED);
  const stop = AbortSignal.timeout(MEASURE_MS);
  let next = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (next < of.length && !stop.aborted) { const f = of[next++]; const says = await saysOf(f.file, stop); if (says) f.says = says; }
  }));
}
// Where versions are saved: what a version does not use, and nothing says where it came from, is not sure.
function leaveUnsure(files, v) {
  for (const [dir, of] of Map.groupBy(files.filter((f) => f.state === 'kept'), (f) => path.dirname(f.file))) {
    const beside = v.at.has(dir);
    // What lies beside a clip a version uses is of the same shoot, but for a movie beside the version itself.
    if (!beside && of.some((f) => f.use)) continue;
    const movies = of.filter((f) => f.type === 'video');
    const asked = movies.filter((f) => f.says && !f.use);
    const none = beside ? (f) => !f.says.camera : (f) => !f.says.camera && f.says.program;
    if (asked.every(none)) for (const f of movies) { if (!f.use) f.state = 'made'; }
    else if (beside) for (const f of asked) if (none(f)) f.state = 'made';
    const stills = of.filter((f) => f.type === 'image');
    if (!spread(stills, PICTURES).some((f) => f.use || pictureSays(f.file).camera)) for (const f of stills) f.state = 'made';
    if (!of.some((f) => f.state === 'kept' && f.type !== 'audio')) for (const f of of) if (f.type === 'audio' && !f.use && !f.says?.camera) f.state = 'made';
  }
}

const childOf = (dir, f) => path.join(dir, path.relative(dir, f.file).split(path.sep)[0]);
// The names under a folder that reading it in leaves out, each the highest one that holds no footage:
// folders, files, and a numbered run of files as one name ("frame_#.png").
function leaves(dir, files) {
  const out = new Set();
  const direct = Map.groupBy(files.filter((f) => path.dirname(f.file) === dir), (f) => runOf(f.file));
  for (const [name, of] of direct) {
    const made = of.filter((f) => f.state === 'made');
    if (made.length > 1 && made.length === of.length) out.add(path.join(dir, name));
    else for (const f of made) out.add(f.file);
  }
  for (const [child, of] of Map.groupBy(files.filter((f) => path.dirname(f.file) !== dir), (f) => childOf(dir, f))) {
    if (!holds(of)) out.add(child);
    else if (of.some((f) => f.state === 'made')) for (const x of leaves(child, of)) out.add(x);
  }
  return [...out];
}
// What of it a scan can be told (ingest/folder.mjs): so many, and none with too long a path.
const tellable = (dir, leave) => leave.filter((x) => path.relative(dir, x).length <= 290).slice(0, MOST_SKIPPED);
// The folders to ask for: the highest with no output in them, and one that holds both as itself.
function placesIn(dir, files) {
  if (!holds(files)) return [];
  const kept = files.filter((f) => f.state === 'kept');
  if (files.every((f) => f.state !== 'made')) return [{ folders: [dir], files: kept, leave: [] }];
  if (!kept.some((f) => path.dirname(f.file) === dir)) return [...Map.groupBy(files, (f) => childOf(dir, f))].flatMap(([child, of]) => placesIn(child, of));
  const leave = leaves(dir, files);
  return tellable(dir, leave).length === leave.length ? [{ folders: [dir], files: kept, leave }] : [];
}
// Several as one, as many as can be told.
function joined(list) {
  const out = { folders: [], files: [], leave: [] };
  for (const p of list) if (out.folders.length < MOST_FOLDERS && out.leave.length + p.leave.length <= MOST_SKIPPED) for (const k of Object.keys(out)) out[k].push(...p[k]);
  return out;
}
// The clips a version uses that nobody rendered: one that ffmpeg wrote and that names no camera is footage
// where it is all there is, and no reason to ask a film that has its footage about the folder it lies in.
const taken = (f) => (f.type === 'image' ? pictureSays(f.file).camera : !!f.says && (f.says.camera || !f.says.program));
const usesOf = (files) => [...new Set(files.filter((f) => f.use && taken(f)).map((f) => f.use))].slice(0, MOST_USES);
const isUsed = (p) => p.files.some((f) => f.use);

// The folders elsewhere on this Mac that hold a clip a version names with its path: never a disk, the
// home folder or one of its own (Desktop, Downloads).
function elsewhere(folder, v) {
  const home = os.homedir();
  const out = new Set();
  for (const media of v.uses.values()) {
    if (!media.includes(path.sep)) continue;
    let real = null;
    try { real = fs.realpathSync(path.resolve(folder, media)); } catch { continue; }
    if (!mediaType(real)) continue;
    const dir = path.dirname(real);
    const top = [home, '/Volumes', '/Users'].find((t) => under(dir, t)) ?? '/';
    if (!under(dir, folder) && !madeFolder(path.basename(dir)) && path.relative(top, dir).split(path.sep).filter(Boolean).length >= 2) out.add(dir);
  }
  return [...out].filter((d) => ![...out].some((x) => x !== d && under(d, x))).slice(0, MOST_FOLDERS);
}

const count = (files, type) => files.filter((f) => f.type === type).length;
function lengthOf(files) {
  const list = files.filter((f) => f.type !== 'image');
  const got = list.map((f) => f.says?.seconds).filter((s) => s > 0);
  const sum = got.reduce((a, b) => a + b, 0);
  return !got.length ? { seconds: 0 } : got.length >= list.length ? { seconds: sum } : { seconds: (sum / got.length) * list.length, about: true };
}

// { versions, passed, footage: [{ folders, clips, stills, sounds, seconds, about, bytes, out, leave, uses, by }], left }. passed, out: how
// many files in all and in a place are not read in, by why: made (by an edit), link, hidden (in a folder with a dot in front), cloud. also: folders
// the chat named itself, which may be anywhere (by: 'chat'). skip: folders to be left out (cut0's own). only:
// nothing but `also`. uses: the clips in a place that a version uses, as it names them. left: what in the folder
// is not offered, since an edit made it or nothing says where it came from, by the highest name.
export async function lookIn(folder, { also = [], skip = [], only = false } = {}) {
  const own = (p) => skip.some((s) => under(p, s) || under(s, p));
  const v = only ? NO_VERSIONS : versionsIn(folder);
  const passed = [];
  const here = only ? [] : (await mediaIn(folder, v, { passed })).filter((f) => !own(f.file));
  const there = [];
  for (const dir of only ? [] : elsewhere(folder, v)) if (!own(dir)) there.push({ dir, files: await mediaIn(dir, v, { passed }) });
  const named = [];
  for (const dir of also) named.push({ dir, files: await mediaIn(dir, v, { named: true, passed }) });
  await measure([...here, ...there.flatMap((x) => x.files), ...named.flatMap((x) => x.files)]);
  if (v.count) for (const files of [here, ...there.map((x) => x.files)]) leaveUnsure(files, v);

  // Clips in the folder itself: all of it is the footage. Else each folder in it that holds some.
  const direct = here.some((f) => f.state === 'kept' && f.type !== 'image' && path.dirname(f.file) === folder);
  const found = direct ? placesIn(folder, here)
    : [...Map.groupBy(here.filter((f) => path.dirname(f.file) !== folder), (f) => childOf(folder, f))].flatMap(([child, files]) => placesIn(child, files));
  found.push(...there.flatMap(({ dir, files }) => placesIn(dir, files)));
  const asked = found.filter((p) => !also.includes(p.folders[0]));
  // A few are asked for one by one; of many, those a version uses clips of are one and the rest another.
  const some = asked.length <= MOST_PLACES ? asked : [asked.filter(isUsed), asked.filter((p) => !isUsed(p))].filter((l) => l.length).map(joined);
  const chat = named.map(({ dir, files }) => ({ folders: [dir], files: files.filter((f) => f.state === 'kept'), leave: files.some((f) => f.state === 'made') ? tellable(dir, leaves(dir, files)) : [], by: 'chat' }));
  const seen = new Map([...here, ...there.flatMap((x) => x.files), ...named.flatMap((x) => x.files)].map((f) => [f.file, f]));
  const past = [...new Map(passed.filter((f) => !own(f.file) && !path.dirname(f.file).slice(folder.length).split(path.sep).some(madeFolder)).map((f) => [f.file, f])).values()];
  const linked = (list) => ({ made: 0, link: 0, hidden: 0, cloud: 0, ...Object.fromEntries([...Map.groupBy(list, (f) => f.why)].map(([k, of]) => [k, of.length])) });
  return {
    versions: v.count, passed: linked(past), left: here.some((f) => f.state === 'made') ? leaves(folder, here.filter((f) => f.state !== 'small')).map((x) => path.relative(folder, x)) : [],
    footage: [...some, ...chat].map(({ folders, files, leave, by }) => {
      const uses = usesOf(files);
      const inIt = (f) => folders.some((d) => under(f.file, d));
      // A small picture is no reason to ask for a folder, and is read in with it all the same.
      const small = [...seen.values()].filter((f) => f.state === 'small' && inIt(f) && !leave.some((x) => under(f.file, x))).length;
      const out = { ...linked(past.filter(inIt)), made: leave.length ? [...seen.values()].filter((f) => f.state === 'made' && inIt(f)).length : 0 };
      return {
        folders, clips: count(files, 'video'), stills: count(files, 'image') + small, sounds: count(files, 'audio'), ...lengthOf(files), bytes: files.reduce((n, f) => n + f.bytes, 0),
        ...(Object.values(out).some(Boolean) ? { out } : {}), ...(leave.length ? { leave } : {}), ...(uses.length ? { uses } : {}), ...(by ? { by } : {}),
      };
    }),
  };
}
