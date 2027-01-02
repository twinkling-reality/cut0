// `cut0 call`: one of cut0's tools from the command line, as the chat that works in this folder. The chat's
// key was kept for its own commands when the person said yes (offers.mjs, agent-loop/connection.mjs): it is
// found by the folder, never printed, and goes only to the cut0 that shows it knows it. So a chat has the
// tools at once, with nothing to paste and nothing to restart.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Said, lastPort } from '../cli-said.mjs';
import { askAsLead } from '../lead-door.mjs';
import { foldersOf, keptKeys, readKey, toldBeside } from '../agent-loop/connection.mjs';
import { LIMIT, askCut0 } from '../agent-loop/ask.mjs';

const short = (s) => { const t = String(s).replace(/\s+/g, ' ').trim(); return t.length > 160 ? `${t.slice(0, 157).trimEnd()}...` : t; };
const firstSentence = (s) => /^.*?[.](?=\s|$)/s.exec(String(s))?.[0] ?? String(s);

// The chat of the folder this runs in, or of the nearest one above it.
export function chatOf(keyDir, dir) {
  let real = dir;
  try { real = fs.realpathSync.native(dir); } catch { /* as given */ }
  const all = keptKeys(keyDir).flatMap((c) => foldersOf(keyDir, c.lane).map((f) => ({ lane: c.lane, folder: f.folder })))
    .filter((x) => real === x.folder || real.startsWith(x.folder + path.sep));
  return all.sort((x, y) => y.folder.length - x.folder.length)[0]?.lane ?? null;
}

// Any other command of cut0's (cut0 read, find, propose), asked as that chat; null where no chat works here, or cut0 does
// not know its key any more.
export async function askHere(keyDir, api, { method, route, body }) {
  const lane = keyDir && chatOf(keyDir, process.cwd());
  const key = lane && readKey(keyDir, lane);
  if (!key) return null;
  const r = await askAsLead(api, key.token, { method, lane, route, body });
  return (r.why && !['none', 'starting'].includes(r.why)) || r.status === 401 ? null : r;
}

// Nothing answered. Only where nobody is at the port cut0 is not running: else it is there and this Mac is too busy, or the answer was lost.
export const notAnswered = ({ cause, sent }, { reads }) => (cause === 'ECONNREFUSED' ? 'cut0 is not running: run cut0 use here, which says how to start it.'
  : `cut0 did not answer, as this Mac is very busy or cut0 was just stopped. ${sent && !reads ? 'What you asked for may have been done: read whether it is before you ask again.' : 'Run this again.'}`);

// Words of the person's that go out as theirs are theirs: what they typed in this chat is marked so here (claude-code/this-chat.mjs), and of
// what they did not type nothing goes until the agent says whose it is. Where no record of the chat is known, cut0 asks for the mark.
async function marked(args, beside) {
  const all = [...(Array.isArray(args.verdicts) ? args.verdicts : []), args.precedent].filter((v) => typeof v?.text === 'string' && v.text.trim() && [undefined, null, 'verbatim'].includes(v.words_kind));
  const here = all.length ? (await import('../claude-code/this-chat.mjs')).typedHere() : null;
  if (!here) return args;
  const seen = new Map(here(all.map((v) => v.text)).map((x, i) => [all[i], x]));
  const line = (v) => `- "${short(v.text)}". ${seen.get(v).near ? `The nearest they typed: "${short(seen.get(v).near)}"` : 'They typed nothing near it'}.`;
  const not = all.filter((v) => !seen.get(v).theirs);
  const open = not.filter((v) => !v.words_kind);
  if (open.length) throw new Said(['Nothing was sent: these are not what they typed in this chat.', ...open.map(line), 'Give their own sentence as text. Where you put it into words, say "words_kind": "paraphrase"; where they said it to you somewhere else, letter for letter, "verbatim".'].join('\n'));
  if (not.length) await beside(['Marked as their words, and not typed in this chat:', ...not.map(line), 'Where you worded one of them, send it again with "words_kind": "paraphrase", and it is put right.'].join('\n'));
  const own = (v) => (seen.get(v)?.theirs ? { ...v, words_kind: 'verbatim' } : v);
  return { ...args, ...(Array.isArray(args.verdicts) ? { verdicts: args.verdicts.map(own) } : {}), ...(args.precedent ? { precedent: own(args.precedent) } : {}) };
}

// beside: what the chat has to know goes with the answer where its program runs no hooks of cut0's, on the other
// output, so that the answer stays the JSON it is.
export async function callTool(a, [tool, json], { keysOf, readJson, out = console.log, beside = (text) => new Promise((res) => { process.stderr.write(`${text}\n`, () => res()); }) }) {
  const { TOOLS, FULL_TOOLS } = await import('../mcp.mjs');
  const list = TOOLS.filter((t) => t.name !== 'open_shown');
  if (!tool) { for (const t of list) out(`${t.name}: ${firstSentence(t.description)}`); return 0; }
  const t = list.find((x) => x.name === tool);
  if (!t) throw new Said(`cut0 has no tool ${tool}. They are: ${list.map((x) => x.name).join(', ')}.`);
  if (a.about === true) { const full = FULL_TOOLS.find((x) => x.name === tool) ?? t; out(full.description); out(JSON.stringify(full.inputSchema)); return 0; }
  let args = {};
  if (a.file !== undefined) args = readJson(a.file);
  else if (json !== undefined) { try { args = JSON.parse(json); } catch (e) { throw new Said(`What follows ${tool} is not valid JSON: ${e.message}. Give an object, as '{"project":"my-film"}', or a file with --file.`); } }
  const keyDir = await keysOf(a);
  const lane = typeof a.lane === 'string' ? a.lane : chatOf(keyDir, process.cwd());
  const key = lane && readKey(keyDir, lane);
  if (!key) throw new Said(lane ? `cut0 keeps no key of ${lane}.` : 'cut0 is not on in this folder yet: run cut0 use here, and the person says yes on the page it names.');
  if (tool === 'relay') args = await marked(args, beside);
  const port = lastPort(keyDir);
  const pictures = tool === 'look_at_frames';
  const r = await askAsLead(port ? `http://127.0.0.1:${port}` : key.api, key.token, {
    method: 'POST', lane, ...(pictures ? { route: '/mcp', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } } } : { route: `/api/tools/${tool}`, body: args }),
  });
  if (r.why === 'none') throw new Said(notAnswered(r, { reads: t.annotations?.readOnlyHint === true }), 1);
  if (r.why === 'starting') throw new Said(`${r.line} Nothing was asked. Run this again when it is up.`, 1);
  if (r.why || r.status === 401) throw new Said(`cut0 does not know the key of ${lane} any more: the person disconnected it, or another cut0 runs now.`);
  if (r.status > 299) throw new Said(`Refused. ${String(r.out?.line ?? JSON.stringify(r.out)).replace(/^Refused[.:] /, '')}`);
  out(JSON.stringify(pictures ? stillsOf(r.out) : r.out));
  const cwd = toldBeside(keyDir, lane);
  if (!cwd) return 0;
  const n = await askCut0({ keyDir, lane, tool: 'version_faults', args: { at: 'step', cwd, beside: true }, most: performance.now() + LIMIT.step }).catch(() => ({ why: 'none' }));
  if (!n.why && n.text) { await beside(n.text); await n.said(); }
  return 0;
}

// The stills of an answer, each in a file of its own for the agent to open, in a new folder that only this person's
// account can read; the answer names each beside its time. cut0 let them go, and counted them, as in a chat.
function stillsOf(answer) {
  const said = answer?.result?.content ?? [];
  const text = said.find((c) => c.type === 'text')?.text;
  if (answer?.error || answer?.result?.isError || !text) throw new Said(`Refused. ${String(answer?.error?.message ?? text ?? 'cut0 gave no answer.').replace(/^Refused[.:] /, '')}`);
  const facts = JSON.parse(text);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-stills-'));
  const files = said.filter((c) => c.type === 'image').map((c, i) => {
    const file = path.join(dir, `${i + 1}.jpg`);
    fs.writeFileSync(file, Buffer.from(c.data, 'base64'), { mode: 0o600 });
    return file;
  });
  if (facts.sheet) return { ...facts, sheet: { ...facts.sheet, file: files[0] ?? null }, look: `Open the file to see it, and remove ${dir} when you have.` };
  return { ...facts, frames: facts.frames.map((f, i) => ({ ...f, file: files[i] ?? null })), look: `Open each file to see it, and remove ${dir} when you have.` };
}
