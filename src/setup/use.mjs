// `cut0 use`: what an agent runs when the person says "use cut0", in the folder they work in. It looks at
// the folder (look.mjs), asks cut0 to put one question to the person about all it would do there
// (offers.mjs), and gives the agent the line that hands them the page. Nobody types a path. Once the person
// has pressed Connect Claude it asks nothing where nothing of theirs changes: the chat is connected at once
// and the film opens on their screen. Else nothing is on before their press. Run again it says where things stand: waiting, on, or a no; --wait stays
// until they have answered, so that an agent that runs it beside its work goes on by itself.
import fs from 'node:fs';
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { projectFolder } from '../claude-code/hook-settings.mjs';
import { CLONE } from '../key-folder.mjs';
import { clock, plural } from '../agent-loop/words.mjs';
import { beginLine, callLine, endLine, mcpAdd, SIGN_IN_LINE, startLine, useLine } from '../agent-loop/lines.mjs';

const EVERY_MS = 2000;
const MOST_WAIT_MS = 12 * 3600000;
const SAY = 'Say this to the person, in the language you speak with them, the address as it stands:';
// What an agent says once its chat was connected with no press: where the film is, and what still waits there.
const openLines = (r) => [
  SAY,
  `  ${r.there ? `${r.title} is in cut0, which you have open` : r.opened ? `cut0 opened ${r.title} on your screen` : `This chat is in ${r.title} again`}: ${r.url}`,
  ...(r.asks ? [`  ${r.asks.clips ? `${plural(r.asks.clips, 'clip')} from outside this folder` : 'Footage from outside this folder'} can be read in too: one press there.`] : []),
  ...(r.signed === false ? [`  ${SIGN_IN_LINE}`, 'Never do that for them: it signs in as the person.'] : []),
];

// What an agent does with cut0 once it is on. call, begin, end: the lines that run a tool in this folder,
// that say as a turn begins what the person decided, and as it ends what there is to say to them. add: the
// line that puts its tools in the list of Claude Code, or null in another program.
export const howLines = ({ project, chat, hooks, follows, call, begin, end, add = null }) => [
  `cut0 is on in this folder: the film is ${project}${chat ? `, and this chat is ${chat} there` : ''}.`,
  ...(chat ? [
    `Its tools, one at a time: ${call} <tool> '<json>'. Without a tool it lists them; ${call} <tool> --about says what one takes. Nothing has to be restarted.`,
    `Begin with: ${call} brief '{"project":"${project}"}'. Then find footage with find, and read how to work with it in ${path.join(CLONE, 'skills', 'cut0', 'SKILL.md')}.`,
    ...(add ? [`If you want its tools in this chat's own list too, from its next start, run this once. They find cut0 again by themselves after it was stopped: ${add}`] : []),
  ] : []),
  follows ? 'Save each version of a part as <part>-v1.json, <part>-v2.json in this folder, with its preview movie beside it (docs/how-to/work-folders.md there says what is in one): it appears in cut0 by itself.'
    : 'cut0 follows no versions in this folder: give it each version with propose_many.',
  ...(chat ? [
    `As you end a turn in which you made something to look at, cut0 gives you one line with a link, once, and you end your answer with it: ${end}`,
    `As you begin a turn, what they picked, refused or wrote since: ${begin}`,
    ...(hooks ? ['Claude Code does both by itself in a chat that starts here from now on. In this one, run the two until cut0 has once spoken by itself.'] : []),
  ] : []),
];
// What the agent says when cut0 cannot be asked.
const offLines = (start) => [
  'cut0 is not running on this Mac, so nothing was asked and nothing is on.',
  `Start it, then run this again: ${start}`,
  'If you may not start it yourself, say this to the person, in the language you speak with them:',
  `  cut0 is not running. Open Terminal, paste this line and press Return: ${start}`,
];

// at: { ask, keysOf, dataOf, notSent }: how the command line reaches cut0 (bin/cut0.mjs). adds: for cut0
// ingest with nobody at a terminal, the one folder of footage it names is asked about; null comes back when
// that is in the film already, so that it goes on, and 'off' when cut0 is not there.
export async function use(a, [given], { ask, keysOf, dataOf, notSent, env = process.env, out = console.log, adds = false }) {
  const here = () => { try { return projectFolder(process.cwd()); } catch (e) { if (adds && e instanceof Said) return null; throw e; } };
  let folder = given === undefined ? here() : projectFolder(given);
  const keyDir = await keysOf(a);
  const start = () => startLine(keyDir, { data: dataOf(a), ...(Number(a.port) ? { port: Number(a.port) } : {}) });
  const asked = async (method, route, body) => {
    let r;
    try { r = await ask(a, method, route, body); } catch (e) { if (!(e instanceof Said)) throw e; return { off: true }; }
    if (r.why === 'none') return { off: true };
    if (r.why) throw new Said(notSent(r, a).line);
    if (r.status === 401 || r.status === 403 || r.status > 299) throw new Said(r.out?.line ?? 'cut0 did not take the question.');
    return r.out;
  };
  const also = [];
  for (const f of a.footage) {
    const p = path.resolve(f);
    if (!fs.statSync(p, { throwIfNoEntry: false })?.isDirectory()) throw new Said(`There is no folder ${f}.`);
    also.push(fs.realpathSync.native(p));
  }
  folder ??= also[0];
  const { lookIn } = await import('./look.mjs');
  const skip = [dataOf(a), keyDir].flatMap((p) => { try { return p ? [fs.realpathSync(p)] : []; } catch { return []; } });
  // First whether it is there: a large folder takes a moment to look at.
  if (!(await up(a, ask))) { if (adds) return 'off'; offLines(start()).forEach((l) => out(l)); return 1; }
  const seen = await lookIn(folder, { also, skip, only: adds });
  const claude = env.CLAUDECODE === '1' || !!env.CLAUDE_CODE_ENTRYPOINT;
  const r = await asked('POST', '/api/setup', {
    folder, ...(adds ? { adds } : { hear: { hooks: claude }, follow: { versions: seen.versions } }), footage: seen.footage,
    // Run again only to wait, it is for the question as it stands.
    ...(a.wait === true && !also.length ? { stands: true } : {}),
    ...(typeof a.project === 'string' ? { project: a.project } : {}), ...(typeof a.title === 'string' ? { title: a.title } : {}), ...(a.again === true ? { again: true } : {}),
  });
  if (r.off) { if (adds) return 'off'; offLines(start()).forEach((l) => out(l)); return 1; }
  const on = (s) => howLines({ project: s.project, chat: s.on.chat, hooks: s.on.hooks, follows: s.on.follows, call: callLine(keyDir), begin: s.on.chat && beginLine(s.on.chat, keyDir), end: s.on.chat && endLine(s.on.chat, keyDir), add: s.on.chat && s.on.hooks ? mcpAdd(s.on.chat, keyDir) : null });
  if (adds && r.state === 'on' && !r.refused) return null;
  if (a.json === true) { out(JSON.stringify(r)); if (a.wait !== true) return 0; }
  if (r.state === 'on' || (adds && r.state === 'no')) {
    if (a.json) return 0;
    if (also.length && r.refused) out(`The person said no to that footage, or took it out of the film, ${clock(r.refused)}. Do not ask again by yourself. When they ask for it: ${adds ? useLine(keyDir, '--footage', also[0], '--project', a.project, '--again') : 'the same command with --again'}`);
    else [...(r.by_itself || r.opened ? openLines(r) : []), ...on(r)].forEach((l) => out(l));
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
    const part = r.offers.every((k) => k.startsWith('footage:'));
    out(SAY);
    out(`  ${part ? (r.clips ? `There ${r.clips === 1 ? 'is 1 clip' : `are ${plural(r.clips, 'clip')}`} cut0 has not read in: add ${r.clips === 1 ? 'it' : 'them'}?` : 'There is footage cut0 has not read in: add it?') : `cut0 can work with us here. One page shows all it would do, and one press turns it on:`} ${r.url}`);
    if (r.signed === false) out(`  ${SIGN_IN_LINE}\nNever do that for them: it signs in as the person.`);
    // Said while the film has no footage of its own: what the agent made is known to it.
    const left = seen.left.length > 5 ? `${seen.left.slice(0, 5).join(', ')} and ${seen.left.length - 5} more` : seen.left.join(', ');
    const name = useLine(keyDir, '--footage', '<that folder>');
    if (r.footage === false) out(`No footage is asked about: cut0 found none here that is sure to be some.${left ? ` Left out as made by an edit: ${left}.` : ''} If you know the folder it is in: ${name}`);
    else if (r.made && left) out(`Left out as made by an edit: ${left}. If one of them is footage: ${name}`);
    if (a.wait !== true) out(`Then run this beside your work, and go on when it ends: ${useLine(keyDir, ...(r.folder === folder ? [] : [r.folder]))} --wait`);
  }
  if (a.wait !== true) return 0;
  const until = Date.now() + MOST_WAIT_MS;
  for (;;) {
    await new Promise((res) => setTimeout(res, EVERY_MS));
    const s = await asked('GET', `/api/setup?id=${r.id}`).catch((e) => { if (e instanceof Said) return { off: true }; throw e; });
    if (s.state === 'yes') { const now = await asked('POST', '/api/setup', { folder }); if (now.state) { on({ ...now, project: s.project }).forEach((l) => out(l)); return 0; } }
    if (s.state === 'no') { out('The person said no. Go on without cut0, and do not ask again by yourself.'); return 0; }
    if (Date.now() > until) { out('The person has not answered yet. The page stays open to them.'); return 0; }
  }
}
// Whether cut0 is there at all.
async function up(a, ask) {
  try { const r = await ask(a, 'GET', '/api/status'); return r.why !== 'none'; } catch (e) { if (e instanceof Said) return false; throw e; }
}
