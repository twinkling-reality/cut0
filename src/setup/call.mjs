// `cut0 call`: one of cut0's tools from the command line, as the chat that works in this folder. The chat's
// key was kept for its own commands when the person said yes (offers.mjs, agent-loop/connection.mjs): it is
// found by the folder, never printed, and goes only to the cut0 that shows it knows it. So a chat has the
// tools at once, with nothing to paste and nothing to restart.
import fs from 'node:fs';
import path from 'node:path';
import { Said, lastPort } from '../cli-said.mjs';
import { askAsLead } from '../lead-door.mjs';
import { foldersOf, keptKeys, readKey } from '../agent-loop/connection.mjs';

const firstSentence = (s) => /^.*?[.](?=\s|$)/s.exec(String(s))?.[0] ?? String(s);

// The chat of the folder this runs in, or of the nearest one above it.
export function chatOf(keyDir, dir) {
  let real = dir;
  try { real = fs.realpathSync.native(dir); } catch { /* as given */ }
  const all = keptKeys(keyDir).flatMap((c) => foldersOf(keyDir, c.lane).map((f) => ({ lane: c.lane, folder: f.folder })))
    .filter((x) => real === x.folder || real.startsWith(x.folder + path.sep));
  return all.sort((x, y) => y.folder.length - x.folder.length)[0]?.lane ?? null;
}

export async function callTool(a, [tool, json], { keysOf, readJson, out = console.log }) {
  const { TOOLS } = await import('../mcp.mjs');
  const list = TOOLS.filter((t) => t.name !== 'open_shown');
  if (!tool) { for (const t of list) out(`${t.name}: ${firstSentence(t.description)}`); return 0; }
  const t = list.find((x) => x.name === tool);
  if (!t) throw new Said(`cut0 has no tool ${tool}. They are: ${list.map((x) => x.name).join(', ')}.`);
  if (a.about === true) { out(t.description); out(JSON.stringify(t.inputSchema)); return 0; }
  let args = {};
  if (a.file !== undefined) args = readJson(a.file);
  else if (json !== undefined) { try { args = JSON.parse(json); } catch (e) { throw new Said(`What follows ${tool} is not valid JSON: ${e.message}. Give an object, as '{"project":"my-film"}', or a file with --file.`); } }
  const keyDir = await keysOf(a);
  const lane = typeof a.lane === 'string' ? a.lane : chatOf(keyDir, process.cwd());
  const key = lane && readKey(keyDir, lane);
  if (!key) throw new Said(lane ? `cut0 keeps no key of ${lane}.` : 'cut0 is not on in this folder yet: run cut0 use here, and the person says yes on the page it names.');
  const port = lastPort(keyDir);
  const r = await askAsLead(port ? `http://127.0.0.1:${port}` : key.api, key.token, { method: 'POST', route: `/api/tools/${tool}`, body: args, lane });
  if (r.why === 'none') throw new Said('cut0 is not running: run cut0 use here, which says how to start it.', 1);
  if (r.why === 'starting') throw new Said(`${r.line} Nothing was asked. Run this again when it is up.`, 1);
  if (r.why || r.status === 401) throw new Said(`cut0 does not know the key of ${lane} any more: the person disconnected it, or another cut0 runs now.`);
  if (r.status > 299) throw new Said(`Refused. ${r.out?.line ?? JSON.stringify(r.out)}`);
  out(JSON.stringify(r.out));
  return 0;
}
