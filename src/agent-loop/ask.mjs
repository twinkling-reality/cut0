// What the commands a chat runs by itself ask cut0, and how long they may take. Small on purpose: a chat
// waits for it, so nothing of the engine is loaded.
//
// A chat is never held up: the whole command has one limit, counted from when its process started, and
// cut0 stopped, cut0 slow and a key that has ended all come to the same thing, no words and no error.
// The words are printed first and said to be heard after, so what nobody saw is told again.
import { askAsLead } from '../lead-door.mjs';
import { lastPort } from '../cli-said.mjs';
import { paused, pause, readKey } from './connection.mjs';

// The most one command takes, in ms, from the start of its process: what a chat waits for before its
// turn and after a step, and what it waits for once, when it starts.
export const LIMIT = { turn: 1500, step: 1500, start: 3000 };

// What did not fit in an answer about a version, and how a heavy command is run, as cut0 says them: no
// path leaves the door, so the command the chat's own program prints is put in here, on this Mac.
export const moreLine = (left, version) => `- ${left} more: cut0 check ${version} says them all.`;
export const RUN_LINE = 'Put `cut0 run` before ffmpeg and any other heavy command. Often none is needed: show_footage plays clips, preview plays an edit, find gives the words said in a clip.';
const MORE = /^(- \d+ more: )cut0 check (b\d+) says them all\.$/gm;
const USE = /\bcut0 use(?= --footage )/g;
async function runnable(text, lane, keyDir) {
  if (!lane || typeof text !== 'string' || (text.search(MORE) < 0 && text.search(USE) < 0 && !text.includes(RUN_LINE))) return text;
  const { checkLine, runLine, useLine } = await import('./lines.mjs');
  return text.replace(USE, () => useLine(keyDir))
    .replace(MORE, (_, start, version) => `${start}${checkLine(version, lane, keyDir)}`)
    .replace(RUN_LINE, (line) => line.replace('cut0 run', runLine(keyDir)));
}

const since = () => performance.now();

// One question: { text, off, ... } as cut0 answers it, or { why } when there is none. The key is the
// chat's own, from its file in the key folder (lane), there while its hooks are on, and goes only to the cut0 that knows it; or one the
// caller has (given: { api, token }). most: the limit above, or 0 for a wait nobody sits through.
// first: a chat that starts asks also within the minute after cut0 was too slow, since it has heard nothing yet.
export async function askCut0({ keyDir = null, lane = null, given = null, tool, args, most, first = false }) {
  const c = given ?? readKey(keyDir, lane);
  if (!c?.token) return { why: 'off' };
  if (most && !given && !first && paused(keyDir, lane)) return { why: 'slow' };
  const port = given ? null : lastPort(keyDir);
  const api = port ? `http://127.0.0.1:${port}` : c.api;
  const left = () => Math.max(1, most - since());
  const post = given
    ? (name, body, waitMs) => fetch(`${api}/api/tools/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${c.token}` }, body: JSON.stringify(body), ...(waitMs ? { signal: AbortSignal.timeout(waitMs) } : {}) })
      .then(async (r) => ({ status: r.status, out: await r.json().catch(() => ({})) }), () => ({ why: 'none' }))
    : (name, body, waitMs) => askAsLead(api, c.token, { method: 'POST', route: `/api/tools/${name}`, body, lane, waitMs });
  let late = null;
  const asked = post(tool, args, most ? 0 : 70000);
  const r = await (most ? Promise.race([asked, new Promise((resolve) => { late = setTimeout(() => resolve({ why: 'slow' }), left()); })]) : asked);
  clearTimeout(late);
  if (r.why === 'slow') { if (!given) pause(keyDir, lane); return r; }
  if (r.why) return { why: r.why === 'unknown' ? 'ended' : r.why };
  if (r.status === 401) return { why: 'ended' };
  if (r.status !== 200) return { why: 'refused', line: r.out?.line ?? null };
  return {
    ...r.out,
    text: `${await runnable(r.out.text, given ? null : lane, keyDir)}${r.out.sign_in ? `\nAnd add this for them: ${(await import('./lines.mjs')).SIGN_IN_LINE}` : ''}`,
    // Called once the words are out.
    said: async () => { if (r.out.heard) await post('turn_news', { heard: r.out.heard }, most ? Math.max(200, left()) : 5000).catch(() => {}); },
  };
}
