// `cut0 films`: what an agent runs when the person is confused about their films, or something came into the wrong one.
// Alone it prints every film (films-overview.mjs). `cut0 films propose` puts the changes that would set it right to the
// person as one question (film-changes.mjs) and prints the line that hands them the page. Nothing changes before their
// press; --wait stays until they have answered.
import { Said } from '../cli-said.mjs';
import { clock, plural, quoted } from '../agent-loop/words.mjs';
import { SIGN_IN_LINE, startLine } from '../agent-loop/lines.mjs';
import { counts } from './films-overview.mjs';
import { EVERY_MS, MOST_WAIT_MS, SAY, asking, offLines } from './use.mjs';

// The films as lines. A title and the name of a folder are the person's words, so they stand in quotes.
export function filmLines({ films, off_list: off, wrong }) {
  return [
    films.length ? `${plural(films.length, 'film')}, the one last worked in first:` : 'There is no film in cut0.',
    ...films.flatMap((f) => [
      `\n${f.id}  ${quoted(f.title)}`,
      `  ${counts(f)}, last worked in ${clock(f.last_worked)}${f.waits ? `, ${plural(f.waits, 'thing')} ${f.waits === 1 ? 'waits' : 'wait'} for the person` : ''}`,
      ...f.folders.map((x) => `  folder ${x.id}  ${quoted(x.name)}  ${counts(x)}${x.line ? `, ${x.line.charAt(0).toLowerCase()}${x.line.slice(1)}` : ''}${x.reference ? ', as reference' : ''}${x.missing ? ', not on this Mac now' : ''}`),
      `  ${f.chats.length ? `chats: ${f.chats.map((c) => `${c.lane}${c.name ? ` (${c.name})` : ''}, ${c.heard ? `heard ${clock(c.heard)}` : 'never heard'}`).join('; ')}` : 'no chat is connected'}`,
    ]),
    ...(off.length ? ['\nOff the list of films, with all they hold:', ...off.map((f) => `  ${f.id}  ${quoted(f.title)}  ${counts(f)}`)] : []),
    ...(wrong.length ? ['\nWhat looks wrong:', ...wrong.map((w) => `  ${w.line}`)] : []),
  ];
}
const HOW = [
  '\nTo put something right, propose it. The person says yes to all or some of it on one page, nothing changes before, nothing is deleted, and one press undoes it:',
  `  cut0 films propose '[{"do":"move","film":"<id>","folder":"<f-id>","to":"<id>"},{"do":"rename","film":"<id>","title":"<new title>"}]'`,
  '  do is rename (title), take_out (folder), move (folder, to), take_off (the list of films) or bring_back.',
  'Never guess which film they mean: where it is not certain from what they said, ask them first.',
];

export async function films(a, [what, given], { ask, keysOf, dataOf, notSent, readJson, out = console.log }) {
  if (what !== undefined && what !== 'propose') throw new Said(`cut0 films knows no ${what}. Run cut0 films to read them, or cut0 films propose '<changes>' to ask for changes.`);
  const asked = asking(a, { ask, notSent });
  const off = async () => { offLines(startLine(await keysOf(a), { data: dataOf(a), ...(Number(a.port) ? { port: Number(a.port) } : {}) })).forEach((l) => out(l)); return 1; };
  if (what === undefined) {
    const r = await asked('GET', '/api/films');
    if (r.off) return off();
    if (a.json === true) out(JSON.stringify(r)); else [...filmLines(r), ...HOW].forEach((l) => out(l));
    return 0;
  }
  if ((given === undefined) === (typeof a.file !== 'string')) throw new Said(`Give the changes once: cut0 films propose '[{"do":"rename","film":"<id>","title":"<new title>"}]', or --file <changes.json>.`);
  let changes;
  if (given === undefined) changes = readJson(a.file);
  else try { changes = JSON.parse(given); } catch { throw new Said('The changes are no JSON. Put them in single quotes, as cut0 films shows it.'); }
  const r = await asked('POST', '/api/films', { changes: Array.isArray(changes) ? changes : changes?.changes, from: process.cwd(), ...(a.again === true ? { again: true } : {}) });
  if (r.off) return off();
  if (a.json === true) { out(JSON.stringify(r)); if (a.wait !== true || r.state !== 'waiting') return 0; }
  const no = r.no ? `The person said no to ${r.state === 'no' ? 'that' : `${r.no.changes.length} of them`} before, ${clock(r.no.at)}${r.state === 'no' ? ', so nothing was asked' : ', so the page leaves it out'}. Do not ask again by yourself. When they ask for it: the same command with --again` : null;
  if (r.state === 'no') { if (a.json !== true) out(no); return 0; }
  const went = (s) => [`The person said yes${s.left ? `, without ${s.left} of them` : ''}. Done:`, ...s.done.map((l) => `  ${l}`), ...(s.wrong ?? []).map((l) => `  Not done: ${l}`)].forEach((l) => out(l));
  if (r.state === 'yes') { if (a.json !== true) went(r); return 0; }
  if (a.json !== true) {
    out(SAY);
    out(`  ${r.lines.length === 1 ? 'One change to your films' : `${r.lines.length} changes to your films`}, each with a switch. Nothing changes before you say yes: ${r.url}`);
    if (r.signed === false) out(`  ${SIGN_IN_LINE}\nNever do that for them: it signs in as the person.`);
    out('It lists:');
    r.lines.forEach((l) => out(`  ${l}`));
    if (no) out(no);
    if (a.wait !== true) { out('To hear their answer, run the same again with --wait.'); return 0; }
  }
  const until = Date.now() + MOST_WAIT_MS;
  for (;;) {
    await new Promise((res) => setTimeout(res, EVERY_MS));
    const s = await asked('GET', `/api/setup?id=${r.id}`).catch((e) => { if (e instanceof Said) return { off: true }; throw e; });
    if (s.state === 'yes' || s.state === 'no') {
      if (a.json === true) out(JSON.stringify(s));
      else if (s.state === 'no') out('The person said no. Nothing was changed. Do not ask again by yourself.');
      else went(s);
      return 0;
    }
    if (Date.now() > until) { out('The person has not answered yet. The page stays open to them.'); return 0; }
  }
}
