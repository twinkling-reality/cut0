// Keeps cut0 on for the Mac app. The app starts this one program and reads what it says, one line of
// JSON at a time; it starts cut0 (`cut0 serve`, as from a terminal) in a process of its own, starts it
// again after a crash, and stops it when the app goes. When a cut0 runs on this Mac already, however it
// was started, it is joined: none is started beside it, and it is never stopped from here.
//
// It says   { state, line, more, act, does, file, you, ours, port, keys }
//   looking                    it has not looked yet
//   starting, waiting          line says what is waited for. you: for something only the person can do, so
//                              that nothing is at work meanwhile
//   up                         cut0 answers on port; its one-time link is in the folder keys; ours: this
//                              program started it, and stops it
//   off                        none runs, and none is started until the person says so: line says why, act
//                              is the one thing they can do here, when there is one. does: what that is, when it
//                              is not to start cut0: 'log' shows the file named, 'back' goes back to the copy
//                              that more tells of
// more: what stands smaller under the line, a row each.
// It hears  start   start it, or try again, whatever stood in the way
//           look    look now: the Mac woke up
//           shown   the file was shown
//           back    go back to that copy; with the name of one, to it, from a cut0 that runs (mac/back.mjs)
//           the end of its input: the app is gone. It stops the cut0 it started, then ends.
//
// Whether a cut0 that ended is started again goes by what launchd would do (service.mjs): it ends with
// code 0 when it was asked to stop, and when it cannot start for a reason that will not pass.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { lookFor, whoListens } from './place.mjs';
import { COPY, tidy, unfinished } from './back.mjs';
import { nameTime } from '../src/backup.mjs';
import { whenSaid } from '../src/local-time.mjs';
import { alive, folderHolder } from '../src/folder-lock.mjs';
import { keyDirOf, keysRoot, readRecord, realOf } from '../src/key-folder.mjs';
import { SERVICE_ENV } from '../src/cli-said.mjs';
import { LOG_NAME, defaultAgentsDir, lastSaid } from '../src/service.mjs';
import { usualData } from '../src/usual-data.mjs';

// Node takes 4 GB at most by itself, which two films of some thousand clips with a chat in each fill. A Mac with 32 GB or more gives cut0 an eighth, 8 GB at most.
export const roomFor = (bytes) => (bytes >= 32 * 2 ** 30 ? [`--max-old-space-size=${Math.min(8192, Math.floor(bytes / 2 ** 20 / 8))}`] : []);

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The programs cut0 builds from source on a Mac with developer tools. The app brings them built: each
// goes where cut0 looks for it first, under the name of the source it was made from.
const BUILT = {
  'cut0-extract': path.join(REPO, 'native', 'cut0-extract.swift'),
  'cut0-voice': path.join(REPO, 'native', 'cut0-voice.swift'),
  'cut0-listen': path.join(REPO, 'tools', 'listen', 'cut0-listen.swift'),
};
export const builtName = (name) => `${name}-${crypto.createHash('sha256').update(fs.readFileSync(BUILT[name])).digest('hex').slice(0, 12)}`;

export function bringTools(tools, dataDir) {
  for (const n of Object.keys(BUILT)) {
    const name = builtName(n);
    const [from, to] = [path.join(tools, name), path.join(dataDir, 'bin', name)];
    if (!fs.existsSync(from) || fs.existsSync(to)) continue;
    fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
    const part = `${to}.part-${process.pid}`;
    fs.writeFileSync(part, fs.readFileSync(from), { mode: 0o700 });
    fs.renameSync(part, to);
  }
}

// What only the person can put right, while cut0 waits for it.
const THEIRS = /^port \d+ is taken by|disk .*is full|no space/i;
const FULL = 'Your disk is full. Make some room and cut0 starts.';
const AGAIN = 'cut0 keeps stopping right after it starts.';
// Another cut0 has the data, or the port: one that the app can open is joined, whoever started it.
const OTHERS = / is (already|still) (starting|running|stopping) (on|with) | is at work on /i;
const SHUT = 'Another cut0 is running that this app cannot open. Quit it and cut0 starts.';
// Why cut0 is not on, in words for a person who never saw a terminal. why: cut0's own line for its log.
export function whyLine(why, { port, by = null } = {}) {
  if (/^port \d+ is taken by/i.test(why)) return `${by ?? 'Another program'} is using port ${port}, which cut0 needs. Quit ${by ?? 'it'} and cut0 starts.`;
  if (/disk .*is full|no space/i.test(why)) return FULL;
  if (/newer cut0/i.test(why)) return 'Your films were last opened by a newer cut0. Get the newest one.';
  if (OTHERS.test(why)) return SHUT;
  if (/it ended \d+ times in a row/i.test(why)) return AGAIN;
  // Its first sentence: what follows is steps for a terminal.
  return `cut0 did not start: ${/^.*?[.:](?=\s|$)/.exec(why)?.[0].replace(/:$/, '.') ?? why}`;
}

// The record of the film cannot be opened, or ends elsewhere than it did: a copy may be put in its place.
const HURT = /cut0\.db is damaged|not a database cut0 can read|event log|accept-log/i;
// A healthy DB opened with the wrong or missing log.key is a key problem, never DB corruption.
const MISSING_KEY = /was chained with a key that is not in/i;
export const BACK = 'Go back to the last good copy';
const KEPT = 'What came after it is kept in a folder, nothing is deleted.';
// When a copy was made, by its name; and the offer to go back to it.
const madeAt = (copy) => whenSaid(nameTime(copy.slice(5, 21)));
const offer = (line, copy) => ({ line, more: [`Last good copy: ${madeAt(copy)}. ${KEPT}`], act: BACK, does: 'back', copy });

// Asked once, since it cannot be undone: an app with a newer cut0 brings the log to its own form.
export const asking = (clone, home = os.homedir()) => ({
  line: 'Your cut0 is off. Start it in this app?',
  more: ['Your films stay where they are. An older cut0 may not open them afterwards.', `Last started from ${shortPath(clone, home)}`],
});
// A place as a person knows it: from their home on, and a long one without the folders in its middle.
const MOST = 48;
export function shortPath(p, home = os.homedir()) {
  const s = p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p;
  if (s.length <= MOST) return s;
  const all = s.split('/');
  const first = all[0] || `/${all[1]}`;
  const rest = all.slice(all[0] ? 1 : 2);
  let end = rest.pop();
  while (rest.length && `${first}/\u2026/${rest.at(-1)}/${end}`.length <= MOST) end = `${rest.pop()}/${end}`;
  return `${first}/\u2026/${end}`;
}

export function createKeeper({
  say, env = process.env, tools = null, node = process.execPath, root = keysRoot(), usual = usualData(), usualPort = 4756, agentsDir = defaultAgentsDir(),
  serve = null, look = lookFor, back = null, everyMs = 100, restMs = 2000, againMs = 2000,
}) {
  const at = { root, usual, usualPort, agentsDir };
  let told = '';
  const tell = (o) => { const s = JSON.stringify(o); if (s !== told) { told = s; say(o); } };
  let ended = false;
  let child = null;
  // A pause that a word from the app cuts short.
  let wake = () => {};
  const rest = (ms) => new Promise((resolve) => { const t = setTimeout(resolve, ms); wake = () => { clearTimeout(t); resolve(); }; });
  // Whether one may be started: 'own' one this app started last, or a new person's; 'yes' any, the person
  // said so; null none, until they do.
  let may = 'own';
  let off = null; // why none runs: { line, more }
  let wants = null; // the copy to go back to, by its name
  let found = null; // the one to join that had the port already
  let joined = null; // the cut0 this app last joined: { data, keys, port }

  const begin = serve ?? ((p, log) => spawn(node, [...roomFor(os.totalmem()), '--import', new URL('./with-app.mjs', import.meta.url).href, path.join(REPO, 'bin', 'cut0.mjs'), 'serve', '--port', String(p.port), '--data', p.data, ...p.args],
    { cwd: p.data, stdio: ['pipe', log, log], env: { ...env, [SERVICE_ENV]: '1' } }));

  // What mac/back.mjs answers. It is let come to its end, also when the app goes meanwhile.
  const ask = back ?? ((what, p) => new Promise((resolve) => {
    const keys = p.args.indexOf('--keys');
    const bk = p.args.indexOf('--backups');
    execFile(node, [path.join(REPO, 'mac', 'back.mjs'), ...what, '--data', p.data, ...(keys >= 0 ? p.args.slice(keys, keys + 2) : []), ...(bk >= 0 ? p.args.slice(bk, bk + 2) : [])],
      { env, cwd: p.data, maxBuffer: 1 << 20 }, (e, out) => { try { resolve(JSON.parse(out)); } catch { resolve({ line: String(e?.message ?? 'it gave no reason').split('\n')[0] }); } });
  }));
  // Whether there is a copy to go back to, said where cut0 cannot open the film as it is.
  async function lastGood(p, line) {
    tell({ state: 'starting', line: 'Looking for your last good copy' });
    const r = await ask(['look'], p);
    if (r.full) return { line: FULL };
    return r.name ? offer(line, r.name) : { line, more: ['There is no good copy to go back to.'], act: 'Show the log', does: 'log', file: path.join(p.data, LOG_NAME) };
  }
  async function goBack(p, copy) {
    tell({ state: 'starting', line: `Going back to the copy from ${madeAt(copy)}` });
    const r = await ask(['go', copy], p);
    if (r.done) return true;
    off = r.full ? { ...offer('Your disk is full. Free some space, then go back again.', copy), more: ['Nothing is lost.'] }
      : await lastGood(p, 'That copy cannot be used. Nothing was changed.');
    return false;
  }

  // Start cut0 on the data of p and stay with it until it has ended. True when it is to be started again.
  async function ours(p) {
    tell({ state: 'starting', line: p.fresh ? 'Starting cut0' : 'Starting your cut0' });
    const file = path.join(p.data, LOG_NAME);
    let log;
    try {
      if (p.fresh) fs.mkdirSync(p.data, { recursive: true, mode: 0o700 });
      if (tools) bringTools(tools, p.data);
      log = fs.openSync(file, 'a', 0o600);
    } catch (e) { off = { line: whyLine(`its folder ${p.data} cannot be used (${e?.code ?? e?.message}).`) }; return false; }
    const from = fs.fstatSync(log).size;
    const over = new Promise((resolve) => {
      child = begin(p, log);
      child.stdin.on('error', () => {});
      child.on('error', (e) => resolve({ code: null, why: String(e?.message ?? e) }));
      child.on('exit', (code) => resolve({ code }));
    });
    fs.closeSync(log);
    // The person's other programs come first, as with every other way to start cut0.
    try { os.setPriority(child.pid, 10); } catch { /* it has ended already */ }
    if (ended) stopChild();
    let up = false;
    let waits = null;
    let r = null;
    over.then((x) => { r = x; wake(); });
    while (!r) {
      const who = await folderHolder(p.data).catch(() => null);
      if (r) break;
      if (who?.pid === child.pid && who.state === 'up' && who.port) {
        up = true; waits = null;
        tell({ state: 'up', ours: true, port: who.port, keys: keysOf(p), ...(who.status ? { status: who.status } : {}) });
      } else if (who?.pid === child.pid && who.state === 'starting') tell({ state: 'starting', line: who.doing ?? 'Starting your cut0' });
      else if (!up) {
        const s = lastSaid(file, from);
        if (s?.what === 'waits') {
          // What has the port may be a cut0 that started a moment before this one: then that is the one to join.
          const there = THEIRS.test(s.why) ? await look({ ...at, usualPort: p.port, but: child.pid }) : null;
          if (r) break;
          // Its port is the one this data was last on, which need not be where the next look begins.
          if (there?.do === 'join') { found = there; stopChild(); await over; break; }
          if (s.why !== waits || there?.do === 'shut') {
            waits = s.why;
            tell({ state: 'waiting', line: there?.do === 'shut' ? SHUT : whyLine(s.why, { port: p.port, by: (await whoListens(p.port))?.name }), ...(THEIRS.test(s.why) ? { you: true } : {}) });
          }
        }
      }
      await rest(up ? restMs : everyMs);
    }
    child = null;
    if (ended) return false;
    if (found) return true;
    const s = lastSaid(file, from);
    if (r.code === 0) {
      // Waiting longer is the app's to do: it is there, and a service's log is read by nobody.
      if (s?.what === 'not' && ((waits !== null && s.why === waits) || OTHERS.test(s.why))) return true;
      if (wants) return true;
      if (s?.what === 'not' && HURT.test(s.why) && !/newer cut0/i.test(s.why) && !MISSING_KEY.test(s.why)) { off = await lastGood(p, 'cut0 cannot open your film.'); return false; }
      const line = s?.what === 'not' ? whyLine(s.why, { port: p.port }) : up ? 'cut0 was stopped.' : 'cut0 did not start. It gave no reason.';
      off = { line, ...(line === AGAIN ? { more: ['It gave no reason.'], act: 'Show the log', does: 'log', file } : {}) };
      return false;
    }
    if (r.why) { off = { line: `cut0 could not be started: ${r.why}` }; return false; }
    tell({ state: 'starting', line: 'cut0 stopped. Starting it again.' });
    await rest(againMs);
    return !ended;
  }
  // The key folder of the cut0 on p, as it finds it itself: never by what the data folder says.
  const keysOf = (p) => { const i = p.args.indexOf('--keys'); return i >= 0 ? p.args[i + 1] : keyDirOf(realOf(p.data), { root }); };
  const stopChild = () => { try { child?.kill('SIGTERM'); } catch { /* gone */ } };

  async function run() {
    tell({ state: 'looking', line: 'Looking for your cut0' });
    while (!ended) {
      const p = found ?? await look(at);
      found = null;
      if (ended) break;
      if (p.do === 'join') {
        const dataOfJoined = p.data ?? readRecord(p.keys)?.data ?? null;
        joined = { data: dataOfJoined, keys: p.keys, port: p.port };
        const sayUp = (status) => tell({ state: 'up', ours: false, port: p.port, keys: p.keys, ...(status ? { status } : {}) });
        sayUp(dataOfJoined ? (await folderHolder(dataOfJoined).catch(() => null))?.status : null);
        while (!ended && alive(p.pid)) {
          await rest(restMs);
          if (ended || !alive(p.pid)) break;
          if (dataOfJoined) sayUp((await folderHolder(dataOfJoined).catch(() => null))?.status);
        }
        // Whoever started it decides when it runs: it is not started again in its place.
        may = null; off = { line: 'Your cut0 was stopped outside this app.' };
        continue;
      }
      if (p.do === 'wait') { tell({ state: 'waiting', line: p.line }); await rest(everyMs); continue; }
      if (p.do === 'shut') {
        tell({ state: 'waiting', line: SHUT, you: true });
        await rest(restMs);
        continue;
      }
      // After a joined cut0 stops, Start cut0 must restart that exact cut0, never a different or empty one.
      let target = p;
      if (joined) {
        const hasDir = joined.data && fs.statSync(joined.data, { throwIfNoEntry: false })?.isDirectory() === true;
        if (!hasDir) {
          const disk = joined.data && /^\/Volumes\/[^/]+/.exec(joined.data)?.[0];
          if (disk && !fs.existsSync(disk)) {
            tell({ state: 'off', line: `Your films are on ${path.basename(disk)}, which is not connected. Connect it and cut0 starts.` });
          } else {
            tell({ state: 'off', line: 'Your cut0 was stopped outside this app.', more: ['Start it again the way you started it before, and this app joins it.'] });
          }
          may = null;
          await rest(restMs);
          continue;
        }
        const usualKeys = keyDirOf(realOf(joined.data), { root });
        const customKeys = joined.keys && realOf(joined.keys) !== realOf(usualKeys);
        target = { do: 'start', data: joined.data, port: joined.port, args: customKeys ? ['--keys', joined.keys] : [], fresh: false };
      }
      if (target.do === 'gone') {
        tell({ state: 'off', line: `Your films are on ${target.disk}, which is not connected. Connect it and cut0 starts.` });
        may ??= 'own';
        await rest(restMs);
        continue;
      }
      const asks = (target.do === 'ask' || target.do === 'old') && may !== 'yes';
      if (asks) off ??= target.do === 'ask' ? asking(target.clone) : { line: 'cut0 was used on this Mac before, but this app cannot see where its films are. Start it once the way you did and they show up here. Or start fresh.' };
      if (may === null || asks) {
        const { copy, ...now } = off ?? { line: 'cut0 is not running.' };
        tell({ state: 'off', act: target.do === 'old' ? 'Start fresh' : 'Start cut0', ...now });
        await rest(restMs);
        continue;
      }
      joined = null;
      off = null;
      // One that was cut off in its middle is finished first.
      const copy = wants ?? unfinished(target.data);
      wants = null;
      if (copy && !(await goBack(target, copy))) { may = null; continue; }
      try { tidy(target.data); } catch { /* cut0 says itself what is wrong with its folder */ }
      if (ended) break;
      if (!(await ours(target))) may = null;
    }
  }

  const running = run();
  return {
    hear(word) {
      if (word === 'start') { may = 'yes'; off = null; }
      // Looked at, what is left to do is to try again.
      if (word === 'shown' && off?.does) { const { act, does, file, ...rest } = off; off = rest; }
      if (word === 'back' && off?.copy) { wants = off.copy; may = 'yes'; off = null; }
      const name = /^back (\S+)$/.exec(word)?.[1];
      if (name && child && COPY.test(name)) { wants = name; stopChild(); }
      wake();
    },
    // Stop the cut0 this started, wait until it has ended, and look no more.
    async stop() { ended = true; stopChild(); wake(); await running; },
    running,
  };
}

// Started by the app: node mac/keeper.mjs --tools <folder> [--port <the usual one>]
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
  process.umask(0o077);
  process.stdout.on('error', () => {});
  const k = createKeeper({ say: (o) => process.stdout.write(`${JSON.stringify(o)}\n`), tools: arg('--tools'), ...(arg('--port') ? { usualPort: Number(arg('--port')) } : {}) });
  let ending = false;
  const end = async () => { if (ending) return; ending = true; await k.stop(); process.exit(0); };
  let rest = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => { const lines = (rest + d).split('\n'); rest = lines.pop(); for (const l of lines) k.hear(l.trim()); });
  process.stdin.on('end', end);
  process.stdin.on('error', end);
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, end);
}
