// What cut0 is busy with, for whoever works on it: `kill -USR2 <pid>` writes ten seconds of it down in the data folder, as
// work/busy-<time>.cpuprofile. It holds the names and places of functions in the code and how long each took, nothing of the
// footage or of what was said. No door is opened for it, as a debugger would, and one runs at a time.
import fs from 'node:fs';
import { Session } from 'node:inspector/promises';
import path from 'node:path';

export function busyOnSignal({ dataDir, log = () => {}, ms = 10000, signal = 'SIGUSR2' }) {
  let on = false;
  const write = async () => {
    if (on) return; on = true;
    const session = new Session();
    try {
      session.connect(); await session.post('Profiler.enable'); await session.post('Profiler.start');
      await new Promise((r) => { setTimeout(r, ms).unref?.(); });
      const { profile } = await session.post('Profiler.stop');
      const file = path.join(dataDir, 'work', `busy-${new Date().toISOString().replace(/[:.]/g, '-')}.cpuprofile`);
      fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(profile), { mode: 0o600 });
      log(`what cut0 was busy with is in ${file}`);
    } catch (e) { log(`what cut0 is busy with could not be written down: ${e.message}`); } finally { session.disconnect(); on = false; }
  };
  process.on(signal, write);
  return () => process.off(signal, write);
}
