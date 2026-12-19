// cut0 ingest at the keyboard: a folder with nothing in it, or one that cannot be opened, is said
// before anything is made, and the answer waits for the scan, so it says what was found.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { mediaType } from './ingest/common.mjs';
import { dirRule, namesOf } from './scan-rules.mjs';
import { whichOn } from './doctor-probes.mjs';

const KINDS = { video: ['video', 'videos'], image: ['still', 'stills'], audio: ['sound file', 'sound files'] };
const DOCTOR = 'node bin/cut0.mjs doctor lists what cut0 needs to read footage.';

// Whether a folder holds one file a scan would take in, stopping at the first; left says whether a
// folder of derived files was passed over on the way.
async function anyMedia(folder, { skip, names, derived }) {
  const named = namesOf(names);
  const next = [folder];
  let left = false;
  while (next.length) {
    const dir = next.shift();
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch((e) => { if (dir === folder) throw e; return []; });
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const p = path.join(dir, e.name);
      if (e.isFile() && mediaType(p)) return { any: true, left };
      if (!e.isDirectory()) continue;
      const rule = dirRule(folder, p, { skip, named, derived });
      if (rule === 'named') left = true;
      else if (!rule) next.push(p);
    }
  }
  return { any: false, left };
}

// What is wrong with the folder, in one line with the fix, or null. A path that is not there or is a
// file is left to the daemon, which says so itself.
export async function folderLine(folder, { names = [], derived = false, skip = [] } = {}) {
  if (typeof folder !== 'string' || !folder) return 'ingest needs a folder: --folder /path/to/footage.';
  let found;
  try { found = await anyMedia(await fsp.realpath(folder), { skip, names, derived }); } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null;
    if (e.code === 'EPERM') return `macOS does not let this terminal read ${folder}. Allow it in System Settings, Privacy & Security, Files and Folders, then run this again.`;
    if (e.code === 'EACCES') return `${folder} is not open to you. Change its permissions (chmod u+rx), then run this again.`;
    return `${folder} could not be read (${e.code ?? e.message}). Check that its disk is connected, then run this again.`;
  }
  if (found.any) return null;
  return `There is no video, still or sound file in ${folder} that cut0 reads, so nothing was added. Give the folder that holds the footage.${found.left ? ' Folders of renders, proxies, frames or thumbnails were left out: --derived takes them in too.' : ''}`;
}

export const holds = (assets) => {
  const parts = Object.entries(KINDS).filter(([k]) => assets?.[k] > 0).map(([k, [one, many]]) => `${assets[k]} ${assets[k] === 1 ? one : many}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] ?? null;
};

// Wait for the folder's scan and say what came of it: { out, err, code }. read() gives the project as
// cut0://project/<id> does, or null when cut0 stopped answering; say gets a line when it takes long.
export async function scanLines({ read, project, job, created = false, waitMs = 60000, sayMs = 2000, everyMs = 250, which = whichOn, say = () => {} }) {
  const until = Date.now() + waitMs;
  let sayAt = Date.now() + sayMs;
  let r;
  for (;;) {
    r = await read();
    if (!r) return { out: [], err: [], code: 0 };
    const scan = r.ingest?.by_kind?.scan ?? {};
    if (!scan.queued && !scan.running) break;
    if (Date.now() >= until) {
      return { out: [`cut0 is still looking through the folder${scan.running ? '' : ' (it waits for this Mac to be less busy)'}. It goes on by itself; node bin/cut0.mjs status --project ${project} says how far it is.`], err: [], code: 0 };
    }
    if (Date.now() >= sayAt) { say('Looking through the folder. The first time takes longer: cut0 builds its footage reader.'); sayAt = Infinity; }
    await new Promise((done) => setTimeout(done, everyMs));
  }
  const has = holds(r.project?.assets);
  const left = r.ingest?.scans?.find((s) => s.job === job)?.line ?? null;
  const tool = has && !left ? null : (await which('ffprobe')) ? null : 'ffprobe is not on your PATH, and cut0 reads every file with it. brew install ffmpeg, then run this again.';
  if (!has) return { out: [], err: [`${left ?? 'None of the files in that folder could be read.'} ${tool ?? DOCTOR}`], code: 2 };
  return {
    out: [
      `${project} now holds ${has}. cut0 goes on reading them in by itself.`,
      ...(created ? [`Next, connect the chat that will cut: node bin/cut0.mjs connect --lane editor --project ${project}`] : []),
    ],
    err: left ? [`${left}${tool ? ` ${tool}` : ''}`] : [],
    code: 0,
  };
}
