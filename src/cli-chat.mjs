// The commands of a connected chat: what it hears by itself (cut0 inbox, check and brief with no project;
// src/agent-loop/), the one command Claude Code runs for it (cut0 hook), and the owner putting that in a
// project's settings and taking it out (cut0 hooks add, remove, show).
import fs from 'node:fs';
import path from 'node:path';
import { Said } from './cli-said.mjs';
import { LIMIT, askCut0 } from './agent-loop/ask.mjs';
import { chatOf } from './setup/call.mjs';
import { execFile } from 'node:child_process';
import { foldersOf, isLaneName, keepFolders, keptKeys, readKey } from './agent-loop/connection.mjs';

// Printed and gone from this process, before anything is said to be heard.
const out = (text, to = process.stdout) => new Promise((resolve) => { to.write(text, () => resolve()); });

const NAMELESS = 'No chat of cut0 works in this folder. Run this in the folder cut0 is on in, say which chat with --lane <name>, or give its key in CUT0_LANE_TOKEN.';
// Who asks: the chat named by --lane, whose key cut0 keeps while its hooks are on, or the one whose key is given; with
// neither, the chat that works in this folder.
async function whose(a, { keysOf, apiOf }) {
  const token = a.token ?? process.env.CUT0_LANE_TOKEN;
  if (token) return { given: { api: await apiOf(a), token } };
  const keyDir = await keysOf(a);
  const lane = typeof a.lane === 'string' ? a.lane : chatOf(keyDir, process.cwd());
  if (!lane) throw new Said(NAMELESS);
  if (!readKey(keyDir, lane)) throw new Said(`cut0 keeps no key of ${lane}: it keeps one only while the person has the chat's hooks on (cut0 hooks add). Give the key in CUT0_LANE_TOKEN.`);
  return { keyDir, lane };
}
const of = (a) => ({ ...(typeof a.session === 'string' ? { session: a.session } : {}), ...(typeof a.helper === 'string' ? { helper: a.helper } : {}) });
const ENDED = 'cut0 does not know this chat\'s key: it was disconnected, or it belongs to another cut0. The owner connects it in cut0.';

async function tell(r) {
  if (r.text) { await out(`${r.text}\n`); await r.said(); }
}
// What the owner decided since this chat last heard. Nothing new, cut0 stopped or slow: nothing.
export async function inbox(a, at) {
  const r = await askCut0({ ...(await whose(a, at)), tool: 'turn_news', args: of(a), most: LIMIT.turn });
  if (r.why === 'ended') throw new Said(ENDED);
  if (r.why === 'refused') throw new Said(r.line ?? ENDED);
  if (!r.why) await tell(r);
  return 0;
}
// What is wrong with a version: of a file, or by its id; and with a whole cut that was sent, by its name, which is waited for as long as
// it takes, as its songs and its film may have to be listened to. --at end that got no answer says so beside its answer, and still ends well:
// no words would read as nothing wrong, and a program that runs it by itself is not to fail. --wait: as in brief.
export async function check(a, rest, at) {
  const step = a.at !== undefined;
  if (!rest.length && !step) throw new Said('Name the version: cut0 check <its file, or its id such as b12>. A whole cut that was sent goes by its name: cut0 check lake-v2.');
  const id = rest.length === 1 && /^b\d+$/.test(rest[0]);
  const cut = rest.length === 1 && !id && !step && !/[/\\]|\.[a-z]+$/i.test(rest[0]) && !fs.existsSync(path.resolve(rest[0]));
  const args = { ...of(a), ...(id ? { version: rest[0] } : cut ? { cut: rest[0] } : rest.length ? { files: rest.map((f) => path.resolve(f)) } : {}), ...(step ? { at: String(a.at), cwd: process.cwd() } : {}) };
  const r = await askCut0({ ...(await whose(a, at)), tool: 'version_faults', args, most: a.wait === true || cut ? 0 : step ? LIMIT.step : LIMIT.start });
  if (r.why === 'ended') throw new Said(ENDED);
  if (r.why === 'refused') throw new Said(r.line ?? ENDED);
  if (r.why && !step) { console.error('cut0 did not answer, so nothing was checked.'); return 1; }
  if (r.why && String(a.at) === 'end') console.error('cut0 did not answer in time, so nothing was checked. Run it again with --wait.');
  if (!r.why) await tell(r);
  return 0;
}
// The short brief a chat starts with; --wait: for as long as a busy cut0 needs, up to a minute; --helper: the part a helper of it needs.
export async function brief(a, at) {
  const r = await askCut0({ ...(await whose(a, at)), tool: 'session_brief', args: { ...of(a), ...(a.helper === true ? { session: typeof a.session === 'string' ? a.session : 'by-hand', helper: 'helper' } : {}) }, most: a.wait === true ? 0 : LIMIT.start });
  if (r.why === 'ended') throw new Said(ENDED);
  if (r.why === 'refused') throw new Said(r.line ?? ENDED);
  if (r.why) { console.error('cut0 did not answer, so there is no brief.'); return 1; }
  await tell(r);
  return 0;
}

// ---------- the command Claude Code runs ----------

const MOST_IN = 64 * 1024 * 1024;
async function readIn() {
  const parts = [];
  let size = 0;
  for await (const c of process.stdin) { size += c.length; if (size > MOST_IN) return null; parts.push(c); }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { return null; }
}
// It never fails a chat: whatever goes wrong, it ends with 0 and no words. 2 is the one other end: the
// wait is over, and the words on stderr start a turn.
export async function hook(a, rest, { keysOf }) {
  try {
    const [lane] = rest;
    const { askFor, answerFor } = await import('./claude-code/hooks.mjs');
    const wait = a.wait === true;
    const given = await readIn();
    // Another program than Claude Code says the same moments in words of its own (setup/program-hooks.mjs).
    const other = typeof a.as === 'string' ? await import('./setup/program-hooks.mjs') : null;
    const h = other ? other.asClaude(a.as, given) : given;
    const say = (event, text) => (other ? other.sayTo(a.as, given, text) : answerFor(event, text));
    const own = askFor(h, { wait, again: a.again === true });
    const [q, ...then] = [...(own ? [own] : []), ...(other ? other.askMore(h) : [])];
    if (!q || !isLaneName(lane)) return 0;
    const keyDir = typeof a.keys === 'string' ? a.keys : await keysOf(a);
    const parent = process.ppid;
    for (;;) {
      let r = await askCut0({ keyDir, lane, tool: q.tool, args: q.args, most: q.limit ? LIMIT[q.limit] : 0, first: h.hook_event_name === 'SessionStart' });
      for (const more of then) if (!r.why && !r.text) r = await askCut0({ keyDir, lane, tool: more.tool, args: more.args, most: LIMIT[more.limit] });
      // The program that started it is gone, and nobody is left to wake.
      if (r.again === true && process.ppid === parent) continue;
      if (['ended', 'off'].includes(r.why) && h.hook_event_name === 'SessionStart') {
        const { removeLine } = await import('./agent-loop/lines.mjs');
        await out(say('SessionStart', `cut0 is not connected to this chat any more (${lane}), so nothing of it arrives here. The person can take its lines out of this project's settings: ${removeLine(lane, keyDir)}`));
        return 0;
      }
      // Said once, as a chat starts: what it makes would reach nobody, and it could not know.
      if (r.why === 'none' && h.hook_event_name === 'SessionStart') {
        const { startLine } = await import('./agent-loop/lines.mjs');
        await out(say('SessionStart', `cut0, which keeps the record of this film, is not running, so the person sees nothing of what you make here. Start it: ${startLine(keyDir)} . If you may not, give the person that line to paste into Terminal.`));
        return 0;
      }
      // Too slow to brief it in time: without a word it would begin as if nothing had been decided.
      if (r.why === 'slow' && h.hook_event_name === 'SessionStart') {
        const { briefLine } = await import('./agent-loop/lines.mjs');
        await out(say('SessionStart', `cut0 keeps the record of this film and was too slow just now to tell you what the person decided. Before you work on the film, run this and read what it says: ${briefLine(keyDir, lane)} . It can take a minute.`));
        return 0;
      }
      if (r.why || !r.text) return 0;
      if (wait) { await out(`${r.text}\n`, process.stderr); await r.said(); return 2; }
      // A chat turned on with one yes (cut0 use) has the tools from the command line.
      const tools = h.hook_event_name === 'SessionStart' && foldersOf(keyDir, lane).some((f) => f.by === 'use')
        ? `\ncut0's tools, when you have none of its own: ${(await import('./agent-loop/lines.mjs')).callLine(keyDir)} <tool> '<json>'. Without a tool it lists them.` : '';
      await out(say(h.hook_event_name, `${r.text}${tools}`));
      await r.said();
      return 0;
    }
  } catch { return 0; }
}

// ---------- in a project's settings ----------

async function yes(question) {
  const { createInterface } = await import('node:readline/promises');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { return /^\s*y(es)?\s*$/i.test(await rl.question(question)); } finally { rl.close(); }
}

// The other half of a chat's connection: its tools through cut0's own program (mcp-stdio.mjs) and no more
// over the address. Claude Code keeps that in settings of its own, so its own command does it, in the folder
// the chat was connected in, after the same yes and with its words shown before.
const TOOLS_TOO = (lane, keyDir, { MCP_REMOVE, mcpAdd }) => [
  'And its tools come through a program of cut0\'s own, which finds cut0 again by itself after it was stopped. Two commands put it in the place of the address in Claude Code\'s settings for this folder, with no key in them:',
  `  claude ${MCP_REMOVE.join(' ')}`, `  ${mcpAdd(lane, keyDir)}`,
];
async function toolsToo(lane, keyDir, cwd) {
  const { MCP_REMOVE, mcpWords, mcpAdd } = await import('./agent-loop/lines.mjs');
  const claude = (words) => new Promise((resolve) => { execFile('claude', words, { cwd, timeout: 60000 }, (e) => resolve(!e)); });
  await claude(MCP_REMOVE); // none there is as good
  if (await claude(mcpWords(lane, keyDir))) { console.log('Its tools come through cut0\'s own program now. Restart the chat once.'); return 0; }
  console.error(`Claude Code did not take the second command, so this folder may be without cut0's tools now. Run it yourself here:\n  ${mcpAdd(lane, keyDir)}`);
  return 1;
}

export async function hooks(a, [what, lane], { keysOf, asLead }) {
  const S = await import('./claude-code/hook-settings.mjs');
  const { MOMENTS, hookEntries } = await import('./claude-code/hooks.mjs');
  const { hookLine, removeLine } = await import('./agent-loop/lines.mjs');
  const given = typeof a.folder === 'string' ? a.folder : process.cwd();
  const keyDir = await keysOf(a);
  if (what !== 'remove' || lane !== undefined) if (!isLaneName(lane)) throw new Said(`Name the chat, as cut0 connect named it: cut0 hooks ${what} <chat>.`);
  if (what === 'show') {
    console.log(JSON.stringify({ hooks: hookEntries(hookLine(lane, keyDir ?? '<key folder>')) }, null, 2));
    return 0;
  }
  const folder = S.projectFolder(given);
  const record = (l) => (keyDir && l ? foldersOf(keyDir, l).find((f) => f.folder === folder) : null) ?? null;
  const asks = a.yes !== true;
  const decide = async (question) => {
    if (!asks) return true;
    if (!process.stdin.isTTY) throw new Said('Nothing was changed: nobody is here to say yes. Run it in a terminal, or add --yes.');
    return yes(question);
  };

  if (what === 'add') {
    const command = hookLine(lane, keyDir);
    const plan = S.planAdd(folder, command);
    const on = plan.same && !!readKey(keyDir, lane);
    if (a.tools === true && !keyDir) throw new Said('There is no key folder to read the chat\'s key from. Name your cut0\'s own with --keys.');
    if (on && a.tools === true) {
      console.log([`${plan.file} has the lines already that let the chat hear cut0.`, ...TOOLS_TOO(lane, keyDir, await import('./agent-loop/lines.mjs'))].join('\n'));
      if (!(await decide('Do it? (y/n) '))) { console.log('Nothing was changed.'); return 0; }
      return toolsToo(lane, keyDir, given);
    }
    if (on) { console.log(`${plan.file} has these lines already. Nothing was changed.`); return 0; }
    console.log([
      `For the chat to hear cut0 by itself, cut0 adds this to ${plan.file}${plan.raw === null ? ', which it makes' : ''}:`,
      ...MOMENTS.map(([event, when]) => `  ${event.padEnd(17)}when ${when}`),
      'Each time it runs one command, on this Mac, and hands the chat what your cut0 answers, which is often nothing:',
      `  ${command}`,
      `It holds for this project alone and holds no key: cut0 keeps the chat's key in its own key folder while this is on, readable by you alone.${plan.replaces.length ? ` It takes the place of the lines for ${plan.replaces.join(', ')}.` : ''} ${plan.raw === null ? '' : `Everything else in the file stays${plan.spacing ? ', laid out anew' : ''}. `}To take it out: ${removeLine(lane, keyDir)}`,
      ...(a.tools === true ? TOOLS_TOO(lane, keyDir, await import('./agent-loop/lines.mjs')) : []),
      ...(plan.off ? ['This project switches hooks off (disableAllHooks), so nothing is heard until that is changed.'] : []),
    ].join('\n'));
    if (!(await decide('Add it? (y/n) '))) { console.log('Nothing was changed.'); return 0; }
    const { code } = await asLead('/api/tokens/keep', { lane });
    if (code) { console.error('Nothing was changed.'); return code; }
    if (plan.same) console.log('The lines were there already, and cut0 has the key for them again.');
    else {
      (await import('./claude-code/put-lines.mjs')).putLines({ folder, lane, keyDir, plan });
      console.log('Added. A chat that runs here hears it from its next message on.');
    }
    return a.tools === true ? toolsToo(lane, keyDir, given) : 0;
  }

  // Those of another program stand in its own settings (setup/programs.mjs).
  const others = keyDir ? (lane !== undefined ? [lane] : keptKeys(keyDir).map((k) => k.lane)).filter((l) => record(l)?.program) : [];
  for (const l of others) {
    const { programName, takeProgram } = await import('./setup/programs.mjs');
    const r = record(l);
    const { left } = takeProgram(r.program, { folder, lane: l, keyDir, wrote: r.wrote ?? [] });
    keepFolders(keyDir, l, foldersOf(keyDir, l).filter((f) => f.folder !== folder));
    console.log(left.length ? `cut0's lines are still in ${left.join(', ')}: cut0 cannot take them out as they stand there. Take them out by hand.` : `Took cut0's lines for ${l} out of the settings of ${programName(r.program)}. The rest is as it was.`);
  }
  if (others.length && lane !== undefined) return 0;
  const plan = S.planRemove(folder, (l) => record(l)?.made ?? null);
  if (!plan || (lane !== undefined && !plan.lanes.includes(lane))) { console.log(`${path.join(folder, S.SETTINGS)} holds no lines of ${lane ?? 'cut0'}. Nothing was changed.`); return 0; }
  S.remove(plan);
  if (keyDir) for (const l of plan.lanes) keepFolders(keyDir, l, foldersOf(keyDir, l).filter((f) => f.folder !== folder));
  console.log(plan.gone ? `Took out cut0's lines, and ${plan.file} with them: nothing else was in it.` : `Took cut0's lines out of ${plan.file}. The rest is as it was.`);
  return 0;
}
