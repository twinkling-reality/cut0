// `cut0 use`: what an agent runs when the person says "use cut0", in the folder they work in. It looks at
// the folder (look.mjs), asks cut0 to put one question to the person about all it would do there
// (offers.mjs), and gives the agent the line that hands them the page. Nobody types a path. Once the person
// has pressed Connect Claude it asks nothing where nothing of theirs changes: the chat is connected at once
// and the film opens on their screen. Else nothing is on before their press. Run again it says where things stand: waiting, on, or a no; --wait stays
// until they have answered, so that an agent that runs it beside its work goes on by itself.
//
// Which program the agent runs in is found by itself (programs.mjs), or said with --for; --show prints what a yes
// would write in that program's settings, and asks nothing.
import fs from 'node:fs';
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { projectFolder } from '../claude-code/hook-settings.mjs';
import { CLONE } from '../key-folder.mjs';
import { clock, plural } from '../agent-loop/words.mjs';
import { beginLine, callLine, closeLine, CUT0_LINE, endLine, kitLine, mcpAdd, newsLine, shortLine, SIGN_IN_LINE, startLine, useLine } from '../agent-loop/lines.mjs';
import { outSaid } from './made.mjs';
import { recounter } from './recount.mjs';
import { SPEECH_ASK } from '../speech-switch.mjs';
import { PROGRAMS, foundHere, isProgram, planProgram, programName, whoAsks } from './programs.mjs';

export const EVERY_MS = 2000;
export const MOST_WAIT_MS = 12 * 3600000;
export const SAY = 'Say this to the person, in the language you speak with them, the address as it stands:';
// Every kind of file by its number, as the person says yes to all of them: "137 clips, 53 photos and 1 sound file".
const allOf = (f) => (f.clips ?? 0) + (f.stills ?? 0) + (f.sounds ?? 0);
const filesOf = (f) => { const what = [[f.clips, 'clip'], [f.stills, 'photo'], [f.sounds, 'sound file']].filter(([n]) => n).map(([n, one]) => plural(n, one)); return what.length > 1 ? `${what.slice(0, -1).join(', ')} and ${what.at(-1)}` : what[0] ?? null; };
// The footage they left off with their yes, said to the agent at once: else it looks for clips nobody gave it.
export const leftOffLine = (off, again) => `The person said yes and left the footage off: ${filesOf(off) ?? 'what is'} in ${off.folders.slice(0, 3).join(', ')}${off.folders.length > 3 ? ` and ${off.folders.length - 3} more folders` : ''}. So cut0 has none of it. Tell them so in one sentence, and ask for it again only when they want it in: ${again}`;
// What an agent says once its chat was connected with no press: where the film is, and what still waits there.
const openLines = (r) => [
  SAY,
  `  ${r.there ? `${r.title} is in cut0, which you have open` : r.opened ? `cut0 opened ${r.title} on your screen` : `This chat is in ${r.title} again`}: ${r.url}`,
  ...(r.asks ? [`  ${filesOf(r.asks) ? `${filesOf(r.asks)} outside this folder` : 'Footage outside this folder'} can be added too, with one press there.`] : []),
  ...(r.signed === false ? [`  ${SIGN_IN_LINE}`, 'Never do that for them: it signs in as the person.'] : []),
];

// What an agent does with cut0 once it is on. call, begin, end: the lines that run a tool in this folder,
// that say as a turn begins what the person decided, and as it ends what there is to say to them. add: the
// line that puts its tools in the list of Claude Code, or null in another program. program: which other one
// its lines were put in the settings of, or null. folder: which one it is, said since an agent may stand in another
// than it believes. permissions: the address of the switches that only the person turns.
export const howLines = ({ project, folder = null, chat, hooks, follows, words = true, permissions = null, call, begin, end, kit, add = null, program = null, unsure = null }) => [
  `cut0 is on in this folder: the film is ${project}${chat && !unsure ? `, and this chat is ${chat} there` : ''}.${folder ? ` The folder is ${folder}.` : ''}`,
  ...(unsure ? [`${unsure.length} chats are connected here: ${unsure.join(', ')}. cut0 cannot tell which of them you are, and the lines below are for ${chat}. If you are another one, run this again with --lane and its name.`] : []),
  ...(chat ? [
    `Below, cut0 is short for: ${CUT0_LINE()}`,
    `To make a film here, run this first. Its page has all a first cut needs: what they asked for, every clip, the songs, pictures to look at, and the exact next command: ${kit.replace('<command>', 'begin .')}`,
    `Begin with what they asked for so far and where the film stands, one page: ${call} read '{"uri":"cut0://so-far/${project}"}', where there is a cut already. From their comments to the finished file: ${path.join(CLONE, 'docs', 'how-to', 'make-a-film.md')}`,
    `What they want of the film, and what they think of it, keep in the same turn and in their own words, each wish by itself, also before there is a cut, since the next chat knows only that: ${call} relay '{"project":"${project}","version":"<the cut>","verdicts":[{"text":"love this shot","verdict":"yes","t":"0:32"}]}'. verdict is yes (that shot stays), lock (the stretch stays as it is), no, note, or rule (it holds in every cut). Leave t out where it is about the whole film, and version where there is no cut yet.`,
    `As you begin a turn, what they picked, refused or wrote since (nothing printed, nothing new): ${begin}`,
    `As you end one in which you made something to look at, the line with the link that ends your answer (nothing printed, nothing to add): ${end}`,
    ...(hooks ? [`${programName(program) ?? 'Claude Code'} does both by itself in a chat that starts here from now on. In this one, run the two until cut0 has once spoken by itself.`]
      : program ? [`From its next start what they decided comes with the answers of cut0's tools${program === 'claude-desktop' ? '' : ', and only the second of the two is left to run'}.`] : []),
    `All its tools: ${call} <tool> '<json>', a list of them without a tool, what one takes with --about. How to work with them: ${path.join(CLONE, 'skills', 'cut0', 'SKILL.md')}`,
    ...(program ? [`From its next start ${programName(program)} has these tools in its own list. Say this to the person, once: ${PROGRAMS[program].after}`, ...(PROGRAMS[program].home ? [] : ['What cut0 wrote in its settings here holds paths of this Mac: leave it out of a commit.'])] : []),
    ...(add ? [`If you want them in this chat's own list too, from its next start, run this once: ${add}`] : []),
  ] : []),
  follows ? 'Save each version of a part as <part>-v1.json, <part>-v2.json in this folder, with its preview movie beside it (docs/how-to/work-folders.md there says what is in one): it appears in cut0 by itself.'
    : 'cut0 follows no versions in this folder: give it each version with propose_many.',
  ...(chat && !words ? [`What people say in the footage is not given to you. ${SPEECH_ASK}`] : []),
  ...(chat && permissions ? [`When you ask them for a permission, give them the address where it is turned on: ${permissions}`] : []),
];
// What the agent says when cut0 cannot be asked.
export const offLines = (start) => [
  'cut0 is not running on this Mac, so nothing was asked and nothing is on.',
  `Start it, then run this again: ${start}`,
  'If you may not start it yourself, say this to the person, in the language you speak with them:',
  `  cut0 is not running. Open Terminal, paste this line and press Return: ${start}`,
];

// One call to cut0 for a command an agent runs: its answer, { off: true } when cut0 is not there, or why not.
export const asking = (a, { ask, notSent }) => async (method, route, body) => {
  let r;
  try { r = await ask(a, method, route, body); } catch (e) { if (!(e instanceof Said)) throw e; return { off: true }; }
  if (r.why === 'none') return { off: true };
  if (r.why) throw new Said(notSent(r, a).line);
  if (r.status === 401 || r.status === 403 || r.status > 299) throw new Said(r.out?.line ?? 'cut0 did not take the question.');
  return r.out;
};

// at: { ask, keysOf, dataOf, notSent }: how the command line reaches cut0 (bin/cut0.mjs). adds: for cut0
// ingest with nobody at a terminal, the one folder of footage it names is asked about; null comes back when
// that is in the film already, so that it goes on, and 'off' when cut0 is not there.
export async function use(a, [given], { ask, keysOf, dataOf, notSent, env = process.env, out = console.log, adds = false }) {
  const here = () => { try { return projectFolder(process.cwd()); } catch (e) { if (adds && e instanceof Said) return null; throw e; } };
  let folder = given === undefined ? here() : projectFolder(given);
  const keyDir = await keysOf(a);
  const start = () => startLine(keyDir, { data: dataOf(a), ...(Number(a.port) ? { port: Number(a.port) } : {}) });
  const asked = asking(a, { ask, notSent });
  const also = [];
  for (const f of a.footage) {
    const p = path.resolve(f);
    if (!fs.statSync(p, { throwIfNoEntry: false })?.isDirectory()) throw new Said(`There is no folder ${f}.`);
    also.push(fs.realpathSync.native(p));
  }
  folder ??= also[0];
  if (a.for !== undefined && a.for !== 'claude-code' && !isProgram(a.for)) throw new Said(`cut0 knows no program ${a.for}. Give one of: claude-code, ${Object.keys(PROGRAMS).join(', ')}.`);
  const asks = a.for ?? await whoAsks({ env });
  const program = isProgram(asks) ? asks : null;
  if (a.show === true) return showWhat(program, { folder, keyDir, out, env });
  const { lookIn } = await import('./look.mjs');
  const skip = [dataOf(a), keyDir].flatMap((p) => { try { return p ? [fs.realpathSync(p)] : []; } catch { return []; } });
  // First whether it is there: a large folder takes a moment to look at.
  if (!(await up(a, ask))) {
    if (adds) return 'off';
    if (env.CODEX_SANDBOX_NETWORK_DISABLED) out('Codex keeps the commands it runs in its sandbox from reaching cut0. If cut0 runs on this Mac, run this again and ask the person to let it run outside the sandbox. Its tools need no such thing once they are on.');
    offLines(start()).forEach((l) => out(l));
    return 1;
  }
  // Which chat asks, where several work in the folder.
  const session = env.CLAUDE_CODE_SESSION_ID || env.CODEX_THREAD_ID;
  const which = typeof a.lane === 'string' ? { lane: a.lane } : session ? { session } : {};
  const seen = await lookIn(folder, { also, skip, only: adds });
  const r = await asked('POST', '/api/setup', {
    folder, ...(adds ? { adds } : which), ...(adds ? {} : { hear: { hooks: program ? PROGRAMS[program].hooks : asks === 'claude-code', ...(program ? { program } : {}) }, follow: { versions: seen.versions } }), footage: seen.footage,
    // Run again only to wait, it is for the question as it stands.
    ...(a.wait === true && !also.length ? { stands: true } : {}),
    ...(typeof a.project === 'string' ? { project: a.project } : {}), ...(typeof a.title === 'string' ? { title: a.title } : {}), ...(a.again === true ? { again: true } : {}),
  });
  if (r.off) { if (adds) return 'off'; offLines(start()).forEach((l) => out(l)); return 1; }
  const on = (s) => howLines({ project: s.project, folder: s.folder ?? folder, chat: s.on.chat, hooks: s.on.hooks, follows: s.on.follows, words: s.on.words, permissions: s.on.permissions ?? null, program: s.on.program ?? null, unsure: s.on.unsure ?? null, ...Object.fromEntries(Object.entries({ call: callLine, begin: newsLine, end: closeLine }).map(([k, l]) => [k, shortLine(l(keyDir, s.on.several ? s.on.chat : null))])), kit: shortLine(kitLine(keyDir)), add: s.on.chat && s.on.hooks && !s.on.program ? mcpAdd(s.on.chat, keyDir) : null });
  const off = (s) => (s.left_off ? [leftOffLine(s.left_off, `${useLine(keyDir)} --again`)] : []);
  if (adds && r.state === 'on' && !r.refused) return null;
  if (a.json === true) { out(JSON.stringify(r)); if (a.wait !== true) return 0; }
  if (r.state === 'on' || (adds && r.state === 'no')) {
    if (a.json) return 0;
    if (also.length && r.refused) out(`The person said no to that footage, or took it out of the film, ${clock(r.refused)}. Do not ask again by yourself. When they ask for it: ${adds ? useLine(keyDir, '--footage', also[0], '--project', a.project, '--again') : 'the same command with --again'}`);
    else [...(r.by_itself || r.opened ? openLines(r) : []), ...off(r), ...on(r)].forEach((l) => out(l));
    return 0;
  }
  if (r.state === 'no') {
    if (!a.json) {
      out(`The person said no to cut0 in this folder, ${clock(r.refused)}. Go on without it, and do not ask again by yourself.`);
      out(`When they ask for it: ${useLine(keyDir)} --again`);
    }
    return 0;
  }
  if (!a.json) {
    const part = r.offers.every((k) => k.startsWith('footage:') || k === 'speech');
    out(SAY);
    out(`  ${part ? (filesOf(r) ? `There ${allOf(r) === 1 ? 'is' : 'are'} ${filesOf(r)} cut0 has not read in: add ${allOf(r) === 1 ? 'it' : 'them'}?` : 'There is footage cut0 has not read in: add it?') : `cut0 can work with us here. One page shows all it would do, and one press turns it on:`} ${r.url}`);
    if (r.signed === false) out(`  ${SIGN_IN_LINE}\nNever do that for them: it signs in as the person.`);
    if (!part) {
      out(`It is for ${r.made ? 'a new film' : 'the film'}, "${r.title}". If that is not the one they mean, run this again with --project <id>, before you say that to the person.`);
      out(`It is asked for the folder ${r.folder ?? folder}. If the film is in another one, go there and run this again, before you say that to the person.`);
      foundLines(seen.footage).forEach((l) => out(l));
    }
    if (r.offers.includes('speech')) out('One thing on that page is off until they turn it on: that you read what people say in the footage, since the words leave this Mac. Only they can turn it on, also where they wrote that you may: say so in the same message, in one sentence.');
    // Files passed over in a place are said with it. The others are in no place, and there is no other word of them.
    const past = Object.fromEntries(Object.entries(seen.passed).map(([k, n]) => [k, n - seen.footage.reduce((s, f) => s + (k === 'made' ? 0 : f.out?.[k] ?? 0), 0)]));
    if (outSaid(past)) out(`Not counted here, and not read in: ${outSaid(past)}.`);
    // Said while the film has no footage of its own: what the agent made is known to it.
    const left = seen.left.length > 5 ? `${seen.left.slice(0, 5).join(', ')} and ${seen.left.length - 5} more` : seen.left.join(', ');
    const name = useLine(keyDir, '--footage', '<that folder>');
    if (r.footage === false) out(`No footage is asked about: cut0 found none here that is sure to be some.${left ? ` Left out as made by an edit: ${left}.` : ''} If you know the folder it is in: ${name}`);
    else if (r.made && left) out(`Left out as made by an edit: ${left}. If one of them is footage: ${name}`);
    if (!part && asks === null) {
      const found = foundHere({ home: env.HOME });
      if (found.length) out(`cut0 cannot tell which program you run in. If it is ${listedOr(found.map(programName))}, run this again with --for ${found.join(' or --for ')}: then its own settings get cut0's tools too.`);
    }
    if (a.wait !== true && !part) {
      out("Then run this, in the same turn. It waits for their yes, keeps each wish of their message, and answers with all you need for a first cut: every clip, the songs, pictures to look at, and the exact next command. Nothing has to be looked at or read before:");
      out(beginLine(keyDir, r.folder ?? folder));
    } else if (a.wait !== true) out(`Then run this beside your work, and go on when it ends: ${useLine(keyDir, ...(r.folder === folder ? [] : [r.folder]), ...(a.for ? ['--for', a.for] : []))} --wait`);
  }
  if (a.wait !== true) return 0;
  const until = Date.now() + MOST_WAIT_MS; const recount = recounter(r.folder ?? folder, (body) => asked('POST', '/api/setup', body), { skip });
  for (;;) {
    await new Promise((res) => setTimeout(res, EVERY_MS));
    const s = await asked('GET', `/api/setup?id=${r.id}`).catch((e) => { if (e instanceof Said) return { off: true }; throw e; });
    if (s.state === 'yes') { const now = await asked('POST', '/api/setup', { folder, ...(s.chat ? { lane: s.chat } : which), ...(program ? { hear: { hooks: PROGRAMS[program].hooks, program } } : {}) }); if (now.state) { [...off(now), ...on({ ...now, project: s.project })].forEach((l) => out(l)); return 0; } }
    if (s.state === 'no') { out('The person said no. Go on without cut0, and do not ask again by yourself.'); return 0; }
    if (s.state === 'waiting') await recount().catch((e) => { if (!(e instanceof Said)) throw e; });
    if (Date.now() > until) { out('The person has not answered yet. The page stays open to them.'); return 0; }
  }
}
const listedOr = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0]);
// Every character a yes would write for a program in a folder, file by file. Nothing is asked and nothing written.
function showWhat(program, { folder, keyDir, out, env }) {
  if (!program) { out(`Say which program: --for ${Object.keys(PROGRAMS).join(', --for ')}. For Claude Code: cut0 hooks show <chat>.`); return 2; }
  const plan = planProgram(program, { folder, home: env.HOME, lane: 'chat-1', keyDir, project: '<film>', end: endLine });
  out(`With the person's yes cut0 writes this for ${programName(program)}, with the chat's own name in the place of chat-1, and takes it out again when the chat is disconnected:`);
  for (const p of plan) out(`\n${p.name}${p.before === null ? ', which it makes' : ', as it will be'}:\n${p.after.trimEnd()}`);
  out(`\nNo key is in any of them. ${PROGRAMS[program].after}`);
  return 0;
}
// What cut0 saw of the footage, so the agent can tell whether it is the right one: a line for each place.
function foundLines(footage) {
  const some = footage.filter((f) => f.clips + f.stills + f.sounds);
  return some.map((f) => {
    return `It found ${filesOf(f)} in ${f.folders.map((x) => path.basename(x)).join(', ')}.${outSaid(f.out) ? ` Not read in with them: ${outSaid(f.out)}.` : ''}`;
  });
}
// Whether cut0 is there at all.
async function up(a, ask) {
  try { const r = await ask(a, 'GET', '/api/status'); return r.why !== 'none'; } catch (e) { if (e instanceof Said) return false; throw e; }
}
