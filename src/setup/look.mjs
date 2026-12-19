// What is in the folder an agent works in, looked at on the agent's own side by `cut0 use` (use.mjs), so
// that the person can be asked about all of it at once: where the footage is, how many clips, how long and
import fs from 'node:fs';
import path from 'node:path';
import { inputOf, run } from '../media.mjs';
import { listMedia, mediaType } from '../ingest/common.mjs';
import { MAX_FILE_BYTES, namedPreview, readVersion, walk } from '../work-folders/version-file.mjs';

const MADE = /^(?:node_modules|exports?|renders?|previews?|output|out|dist|build|cuts?|versions?|prox(?:y|ies)|cache|tmp|temp)$/i;
// A picture smaller than this is an icon or a page's own.
const LEAST_STILL = 500000;
const MOST_PLACES = 3;
const MOST_FOLDERS = 60;
const MOST_MEASURED = 240;
const AT_ONCE = 8;
const MEASURE_MS = 12000;

const bytesOf = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };
async function mediaIn(folder, made) {
  let list = [];
  try { list = await listMedia(folder); } catch { return []; }
  return list.filter((f) => !made.has(f) && !/-(?:preview|v\d+[a-z]?)\.\w+$/i.test(f)).map((f) => ({ file: f, type: mediaType(f), bytes: bytesOf(f) }))
    .filter((f) => f.type !== 'image' || f.bytes >= LEAST_STILL);
}

async function secondsOf(file, signal) {
  try {
    const { stdout } = await run('ffprobe', ['-v', 'error', ...inputOf(file), '-show_entries', 'format=duration', '-of', 'csv=p=0'], { timeoutMs: 8000, signal });
    const s = Number(String(stdout).trim());
    return Number.isFinite(s) && s > 0 ? s : null;
  } catch { return null; }
}
async function lengthOf(files, until) {
  const list = files.filter((f) => f.type !== 'image');
  if (!list.length) return { seconds: 0 };
  const step = Math.max(1, list.length / MOST_MEASURED);
  const of = Array.from({ length: Math.min(list.length, MOST_MEASURED) }, (_, i) => list[Math.floor(i * step)]);
  const stop = AbortSignal.timeout(Math.max(1, until - Date.now()));
  const got = [];
  let next = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (next < of.length && !stop.aborted) { const s = await secondsOf(of[next++].file, stop); if (s !== null) got.push(s); }
  }));
  if (!got.length) return { seconds: 0 };
  const sum = got.reduce((a, b) => a + b, 0);
  return got.length >= list.length ? { seconds: sum } : { seconds: (sum / got.length) * list.length, about: true };
}

const count = (files, type) => files.filter((f) => f.type === type).length;
const footage = (files) => files.length > 0;

export async function lookIn(folder, { also = [], skip = [], only = false } = {}) {
  const own = (p) => skip.some((s) => p === s || p.startsWith(s + path.sep) || s.startsWith(p + path.sep));
  const tree = only ? { json: [] } : walk(folder);
  const made = new Set();
  const named = [];
  let versions = 0;
  for (const { file } of tree.json) {
    if (bytesOf(file) > MAX_FILE_BYTES) continue;
    let raw = '';
    try { raw = fs.readFileSync(file, 'utf8'); } catch { continue; }
    const v = readVersion(raw, file)?.version;
    if (!v) continue;
    versions++;
    named.push({ file, part: v.part, version: v.version });
    if (v.preview) { try { const p = namedPreview(folder, file, v.preview); if (p?.file) made.add(p.file); } catch { /* not there */ } }
  }
  const places = [];
  const put = (folders, files) => places.push({ folders, files });
  const here = only ? [] : (await mediaIn(folder, made)).filter((f) => !own(f.file));
  // Clips in the folder itself: all of it is the footage. Else each folder in it that holds some.
  if (here.some((f) => path.dirname(f.file) === folder && f.type !== 'image')) put([folder], here);
  else {
    const by = new Map();
    for (const f of here) {
      const child = path.join(folder, path.relative(folder, f.file).split(path.sep)[0]);
      if (child === f.file || MADE.test(path.basename(child))) continue;
      by.set(child, [...(by.get(child) ?? []), f]);
    }
    const all = [...by].filter(([, files]) => footage(files));
    if (all.length > MOST_PLACES) put(all.slice(0, MOST_FOLDERS).map(([dir]) => dir), all.slice(0, MOST_FOLDERS).flatMap(([, files]) => files));
    else for (const [dir, files] of all) put([dir], files);
  }
  for (const dir of also) if (!places.some((p) => p.folders.some((x) => dir === x || dir.startsWith(x + path.sep)))) put([dir], await mediaIn(dir, made));
  const until = Date.now() + MEASURE_MS;
  const out = [];
  for (const { folders, files } of places) {
    out.push({
      folders, clips: count(files, 'video'), stills: count(files, 'image'), sounds: count(files, 'audio'),
      ...(await lengthOf(files, until)), bytes: files.reduce((n, f) => n + f.bytes, 0),
    });
  }
  return { versions, footage: out };
}
