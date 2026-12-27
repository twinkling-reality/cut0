// One of cut0's tools, called by the kit as the chat that works in this folder, so with that chat's rights and under its name.
// The kit is a program of its own that only reads cut0's records: what is written there, cut0 itself writes.
import path from 'node:path';
import { readKey } from '../agent-loop/connection.mjs';
import { lastPort } from '../cli-said.mjs';
import { askAsLead } from '../lead-door.mjs';
import { chatOf } from '../setup/call.mjs';

export const hasChat = ({ keyDir, dir }) => !!(keyDir && chatOf(keyDir, path.resolve(dir)));
// { status, out }, or null where cut0 cannot be asked.
export async function asChat({ keyDir, dir }, tool, args) {
  const lane = keyDir && chatOf(keyDir, path.resolve(dir)); const key = lane && readKey(keyDir, lane); if (!key) return null;
  const port = lastPort(keyDir); const r = await askAsLead(port ? `http://127.0.0.1:${port}` : key.api, key.token, { method: 'POST', lane, route: `/api/tools/${tool}`, body: args }).catch(() => null);
  return !r || r.why ? null : r;
}
