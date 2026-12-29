// Which cut0 the Mac app is for: the one that runs on this Mac, however it was started, else the one
// this person has, else a new one. It only looks: nothing is started, made or changed here.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { keyFolders, readRecord, realOf } from '../src/key-folder.mjs';
import { NOTE, folderHolder } from '../src/folder-lock.mjs';
import { probePort } from '../src/doctor-probes.mjs';
import { agentState, optionsOf, readAgent, serveArgsOf } from '../src/service.mjs';
import { lastPort } from '../src/cli-said.mjs';
import { inApp } from '../src/usual-data.mjs';

const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const said = (args) => new Promise((resolve) => { execFile('/usr/sbin/lsof', ['-nP', '-w', ...args], { timeout: 5000, maxBuffer: 1 << 22 }, (_e, out) => resolve(String(out ?? '').split('\n'))); });

// The program that listens on a port: { pid, name }, or null.
export async function whoListens(port) {
  const lines = await said(['-a', `-iTCP:${port}`, '-sTCP:LISTEN', '-F', 'pc']);
  const of = (c) => lines.find((l) => l[0] === c)?.slice(1) ?? null;
  return of('p') ? { pid: Number(of('p')), name: of('c') } : null;
}
// The key folder a running cut0 holds open, when it is not one of those in the usual place.
async function keysHeldBy(pid) {
  for (const l of await said(['-a', '-p', String(pid), '-d', '0-99', '-F', 'n'])) if (l[0] === 'n' && fs.existsSync(path.join(l.slice(1), 'board-link'))) return l.slice(1);
  return null;
}

// Whether pid is a cut0 daemon process, used when a port probe times out before /api/status answers.
async function isCut0Process(pid) {
  return new Promise((resolve) => {
    execFile('/bin/ps', ['-p', String(pid), '-o', 'args='], { timeout: 3000 }, (_e, out) => {
      resolve(/(?:^|[\s/])cut0\.mjs\b|\/cut0\.app\/Contents\/MacOS\/cut0\b/.test(String(out ?? '')));
    });
  });
}

// The folders with keys, the one to look at first in front: the one on the usual port, then the one
// started last. One that a cut0 has taken and not written in yet is one of them.
function known(root, usualPort) {
  const at = (f) => { if (f.record) return Date.parse(f.record.time) || 0; try { return fs.statSync(path.join(f.dir, 'board-link')).mtimeMs; } catch { return 0; } };
  return keyFolders(root).map((f) => ({ ...f, port: lastPort(f.dir), at: at(f) })).filter((f) => f.record || f.port || fs.existsSync(path.join(f.dir, NOTE)))
    .sort((a, b) => Number(b.port === usualPort) - Number(a.port === usualPort) || b.at - a.at);
}

const waits = (who) => ({ do: 'wait', pid: who.pid, line: who.what === 'cut0 restore' ? 'Going back to a copy' : who.what ? `${who.what} is at work on your data.` : who.state === 'stopping' ? 'cut0 is stopping.' : who.doing ?? 'cut0 is starting.' });

// { do, ... }:
//   join   { keys, port, pid }              one runs and answers
//   wait   { line }                         one starts or stops, or a command is at work on the data
//   start  { data, port, args, fresh }      none runs; this app may start it. fresh: a new person's
//   ask    { data, port, args, clone }      none runs, and the last one was started by hand from a
//                                           clone that is still there: starting it here is asked first
//   old    as a start, for a new data folder: an older cut0 was here, and its data is not known
//   gone   { data, disk }                   none runs, and the disk with the data is not connected
//   shut   { port }                         one runs on the usual port, or on this person's data, whose
//                                           keys cannot be found
// but: the process of a cut0 of the app's own, which is passed over.
export async function lookFor({ root, usual, usualPort, agentsDir, but = null, holder = folderHolder, probe = probePort, listens = whoListens, heldBy = keysHeldBy, isCut0 = isCut0Process }) {
  const all = known(root, usualPort);
  const has = async (dir) => { const w = dir ? await holder(dir).catch(() => null) : null; return w && !(but && w.pid === but) ? w : null; };
  // The place for a new person's data too: one may start there at this very moment.
  for (const f of [...all, { dir: null, record: { data: usual } }]) {
    // A running cut0 holds its data folder, then its key folder. One from before that holds neither, and
    // has the database open. One on this data with keys elsewhere is asked for them.
    const data = f.record?.data ?? null;
    const onKeys = await has(f.dir);
    const who = onKeys ?? await has(data);
    if (who?.state === 'up' && who.port) {
      const keys = onKeys || (who.older && f.dir) ? f.dir : who.pid ? await heldBy(who.pid) : null;
      return keys ? { do: 'join', keys, port: who.port, pid: who.pid, data } : { do: 'shut', port: who.port };
    }
    if (who) return waits(who);
  }
  const onPort = await probe(usualPort);
  if (onPort.state === 'cut0' || onPort.silent) {
    const who = await listens(usualPort);
    const keys = who ? await heldBy(who.pid) : null;
    if (keys) {
      const holds = await has(keys);
      if (holds && holds.state !== 'up') return waits(holds);
      if (onPort.state === 'cut0' || holds?.state === 'up') {
        return { do: 'join', keys, port: usualPort, pid: who.pid, data: readRecord(keys)?.data ?? null };
      }
      return { do: 'wait', pid: who.pid, line: 'cut0 is starting.' };
    }
    if (onPort.state === 'cut0') return { do: 'shut', port: usualPort };
    if (who && await isCut0(who.pid)) return { do: 'wait', pid: who.pid, line: 'cut0 is starting.' };
  }
  for (const f of all) {
    const data = f.record?.data;
    if (!data) continue;
    if (!isDir(data)) {
      const disk = /^\/Volumes\/[^/]+/.exec(data)?.[0];
      if (disk && !isDir(disk)) return { do: 'gone', data, disk: path.basename(disk) };
      continue; // Thrown away: what was there is no film of this person's any more.
    }
    const { text } = agentsDir ? await agentState(agentsDir) : { text: null };
    const service = text && realOf(readAgent(text).dataDir) === realOf(data) ? optionsOf(readAgent(text).program.slice(3)) : null;
    const args = service && !service.unknown ? serveArgsOf(service.options).args : [];
    if (f.record.backups && !args.includes('--backups')) args.push('--backups', f.record.backups);
    const at = { data, port: f.port ?? usualPort, args };
    return f.record.clone && isDir(f.record.clone) && !inApp(f.record.clone) ? { do: 'ask', ...at, clone: f.record.clone } : { do: 'start', ...at, fresh: false };
  }
  // An older cut0 kept keys here and did not note where its data is: what it holds is not passed over.
  const old = all.some((f) => !f.record && f.port);
  let port = usualPort;
  while ((await probe(port)).state !== 'free' && port < usualPort + 50) port++;
  return { do: old ? 'old' : 'start', data: usual, port, args: [], fresh: true };
}
