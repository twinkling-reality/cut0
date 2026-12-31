// A song that a command names by its path in the work folder, and that lies in no folder of songs there: the kit only reads cut0's records,
// so it asks the cut0 that runs for that song, which reads the file in where it lies (work-folders/songs.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { placeNamed, songFiles } from '../film-songs.mjs';
import { AUDIO_EXT } from '../media.mjs';
import { asChat } from './as-chat.mjs';

const WAIT_MS = 6000;
// Names of files of sound in a story: "Music/old street.m4a", or without quotes where nothing is empty in it.
export const soundsNamed = (text) => [...String(text).matchAll(/"([^"\n]+)"|'([^'\n]+)'|([^\s"',;]+)/g)].map((m) => m[1] ?? m[2] ?? m[3]).filter((n) => AUDIO_EXT.has(path.extname(n).toLowerCase()));

export async function readInNamed({ store, project, dir, keyDir }, names) {
  const root = path.resolve(dir); const clips = store.db.prepare('SELECT 1 FROM asset_paths WHERE project = ? AND path = ? LIMIT 1');
  for (const name of new Set(names.filter((n) => typeof n === 'string' && AUDIO_EXT.has(path.extname(n).toLowerCase())))) {
    let file; try { file = fs.realpathSync.native(path.resolve(root, name)); } catch { continue; } const there = () => songFiles(store, project).some((f) => f.path === file); if (there() || clips.get(project, file)) continue;
    if (!placeNamed(store, project, file).files) throw new Said(`${name} lies in no work folder that cut0 follows for ${project}, so it does not read it. Put the song into the folder songs of the film's folder.`);
    const uri = `cut0://song/${encodeURIComponent(project)}/${encodeURIComponent(file)}`; const r = await asChat({ keyDir, dir }, 'read', { uri });
    for (const end = Date.now() + (r ? WAIT_MS : 0); !there() && Date.now() < end;) await new Promise((go) => { setTimeout(go, 200); });
    if (!there()) throw new Said(`cut0 has not read in ${name} yet. Read cut0://song/${encodeURIComponent(project)}/${name} and ask again, or put it into the folder songs, where cut0 finds it by itself.`);
  }
}
