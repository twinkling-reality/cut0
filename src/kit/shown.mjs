// `cut0 kit shown`: every movie of this film that was sent in this chat, with what the person typed next, kept in the folder of the film
// (tries.mjs). Run again, it adds what came since. What they said of a movie is what they typed after it, in one go: until the next one is
// sent, or until they were silent for half an hour. Movies sent one right after another have the same answer. What is wrong in the file, where it
// was put right by hand, is said and nothing is written: written anew, it would be gone, and with it what they said.
import fs from 'node:fs';
import path from 'node:path';
import { sentHere } from '../claude-code/shown.mjs';
import { ANSWERS, MOVIE, TRIES_FILE, readTries, stretchOfTry, triesText, writeTries } from '../tries.mjs';
import { probeMedia } from './render-part.mjs';

const SILENT_MS = 30 * 60000;
const MOST_TOLD = 12;
const MOST_WRONG = 5;
const MOST_SHARED = 5;
const count = (k, one) => `${k} ${one}${k === 1 ? '' : 's'}`;
const short = (t, n = 90) => { const s = t.replace(/\s+/g, ' '); return s.length > n ? `${s.slice(0, n - 1).trimEnd()}\u2026` : s; };
const real = (f) => { try { return fs.realpathSync(f); } catch { return path.resolve(f); } };
const ms = (t) => Date.parse(t);
// The files they put to a message, as Claude Code writes them, here without where they lie: where there is nothing else in it they said nothing.
const onlyFiles = (text) => !text.replace(/@"[^"\n]+"|(?<!\S)@(?:<\w+>|\S*[/.])\S*/g, '').trim();
const when = (t) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// What was sent and typed since, put to the tries that were there: { added: [n], answered: [n] }.
export function addShown({ tries, chats }, { chat, read_to, events }, fileOf) {
  const was = chats[chat] ?? {}; const by = new Map(tries.map((t) => [t.n, t]));
  const added = []; const answered = new Set();
  let n = Math.max(0, ...tries.map((t) => t.n)); let open = (was.open ?? []).filter((k) => by.has(k)); let last = was.last ?? null;
  for (const e of events) {
    if (e.typed !== undefined) {
      if (onlyFiles(e.typed)) continue;
      if (last && ms(e.at) - ms(last) > SILENT_MS) open = [];
      if (!open.length) continue;
      for (const k of open) { by.get(k).said.push({ at: e.at, text: e.typed }); answered.add(k); }
      last = e.at;
      continue;
    }
    // The next thing they were sent, a movie of this film or not: what they type from here on is of that.
    if (last) { open = []; last = null; }
    const files = e.sent.filter((f) => MOVIE.test(f)).map(fileOf).filter(Boolean);
    if (!files.length) continue;
    const t = { n: ++n, at: e.at, files: [...new Set(files)].map((file) => ({ file, long_s: null })), told: e.told, said: [], part: null, idea: null, answer: null, after: null, like: null };
    tries.push(t); by.set(t.n, t); added.push(t.n); open.push(t.n);
  }
  if (read_to) chats[chat] = { read_to, open, last };
  return { added, answered: [...answered] };
}

// set: { try, part, idea, answer, after, like }, what the agent says of one of them: of the newest where no number is given.
export async function shownIn(dir, { env = process.env, records, chat, set = {}, probe = probeMedia } = {}) {
  const root = path.resolve(dir); const at = real(root);
  const text = triesText(root); const had = readTries(root); const all = { tries: had.tries, chats: { ...had.chats } };
  if (had.wrong.length) throw new Error([`${TRIES_FILE} cannot be read in ${count(had.wrong.length, 'place')}, so nothing was written into it. Put it right and run this again:`, ...had.wrong.slice(0, MOST_WRONG).map((w) => `  ${w.n ? `Try ${w.n}` : w.field}: ${w.fix}`), ...(had.wrong.length > MOST_WRONG ? [`  and ${had.wrong.length - MOST_WRONG} more`] : [])].join('\n'));
  const of = chat ?? env.CLAUDE_CODE_SESSION_ID;
  const here = sentHere({ env, ...(records ? { root: records } : {}), chat: of, since: all.chats[of]?.read_to ?? null });
  const given = Object.entries(set).filter(([k, v]) => k !== 'try' && v !== undefined && v !== null);
  if (!here && chat) throw new Error(`There is no record of a chat ${chat} on this Mac.`);
  if (!here && !given.length) throw new Error(`This is not run in a chat of Claude Code, so what was sent in it is not known. Name one with --chat <its id>, or write the tries into ${TRIES_FILE} yourself.`);
  const fileOf = (f) => { const rel = path.relative(at, real(f)); return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel.split(path.sep).join('/') : null; };
  const { added, answered } = here ? addShown(all, here, fileOf) : { added: [], answered: [] };
  const by = new Map(all.tries.map((t) => [t.n, t]));
  for (const k of added) for (const f of by.get(k).files) f.long_s = await probe(path.join(root, f.file)).then((p) => Math.round(Number(p?.format?.duration) * 1000) / 1000 || null, () => null);

  if (given.length) {
    const t = set.try === undefined ? all.tries.at(-1) : by.get(Number(set.try));
    if (!t) throw new Error(set.try === undefined ? 'No movie of this film was sent yet.' : `There is no try ${set.try}.`);
    for (const [k, v] of given) {
      if (k === 'answer' && !ANSWERS.includes(v)) throw new Error(`--answer is one of ${ANSWERS.join(', ')}.`);
      if (k === 'after' && (!by.has(Number(v)) || Number(v) === t.n)) throw new Error(`--after is the number of the try it came out of: there is no other try ${v}.`);
      t[k] = k === 'after' ? Number(v) : String(v).trim() || null;
    }
  }
  // Written by hand or from another chat while the movies were looked at: from the start, with what stands there now.
  if (triesText(root) !== text) return shownIn(dir, { env, records, chat, set, probe });
  // Nothing was sent, and nothing is there: no file for it.
  if (all.tries.length || had.there) writeTries(root, all);
  const open = all.tries.filter((t) => !t.idea).map((t) => t.n); const whole = all.tries.filter((t) => !t.files.some(stretchOfTry)).map((t) => t.n);
  const names = (list) => `${list.slice(0, 20).join(', ')}${list.length > 20 ? ` and ${list.length - 20} more` : ''}`;
  const told = added.map((k) => by.get(k));
  // What they typed after several movies is put to each of them, and may be of one alone: that is for the agent to tell.
  const at_each = new Map(); for (const t of all.tries) for (const w of t.said) { const k = `${w.at}\0${w.text}`; if (!at_each.has(k)) at_each.set(k, { text: w.text, of: [] }); at_each.get(k).of.push(t.n); }
  const shared = [...at_each.values()].filter((x) => x.of.length > 1 && x.of.some((k) => added.includes(k) || answered.includes(k)));
  return {
    file: path.join(root, TRIES_FILE), tries: all.tries.length, added, answered, without_idea: open, whole_films: whole,
    line: [
      `${added.length ? `${count(added.length, 'movie')} new` : 'No new movie'}, ${count(all.tries.length, 'try').replace('trys', 'tries')} in ${TRIES_FILE}.`,
      ...told.slice(-MOST_TOLD).map((t) => `  ${t.n} \u00b7 ${when(t.at)} \u00b7 ${t.files.map((f) => f.file).join(', ')} \u00b7 ${t.said.length ? `"${short(t.said[0].text)}"` : 'nothing said yet'}`),
      ...(told.length > MOST_TOLD ? [`  and ${told.length - MOST_TOLD} before these`] : []),
      ...(answered.filter((k) => !added.includes(k)).length ? [`They said something since of ${names(answered.filter((k) => !added.includes(k)))}.`] : []),
      ...(shared.length ? ['They typed this after several movies, so it stands at each of them. It may be of one alone: take it out of said of the others.', ...shared.slice(-MOST_SHARED).map((x) => `  ${names(x.of)} \u00b7 "${short(x.text)}"`), ...(shared.length > MOST_SHARED ? [`  and ${shared.length - MOST_SHARED} before these`] : [])] : []),
      ...(open.length ? [`What they try is not said yet of ${names(open)}: cut0 kit shown . --try ${open.at(-1)} --part Ending --idea "..." --answer no, or write it into the file. Tries of one idea have the same idea; --after is the try it came out of. Take out of said what is of something else.`] : []),
      ...(whole.length ? [`${names(whole)} ${whole.length === 1 ? 'is' : 'are'} longer than 5 minutes: with from_s and to_s beside the file, the stretch they spoke of is a try. Without, it is not shown there.`] : []),
    ].join('\n'),
  };
}
