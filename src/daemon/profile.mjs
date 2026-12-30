// What cut0 is busy with, for whoever works on it: `kill -INFO <pid>` writes ten seconds of it down in the data folder, as
// work/busy-<time>.cpuprofile. It holds the names and places of functions in the code and how long each took, nothing of the
// footage or of what was said. Beside it, work/busy-<time>.asked.json says what was asked for meanwhile: each address without its
// question, by which program, how often and how long it waited. No door is opened for it, as a debugger would, and one runs at a time.
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import fs from 'node:fs';
import { Session } from 'node:inspector/promises';
import path from 'node:path';

const START = 'http.server.request.start'; const END = 'http.server.response.finish';
function countAsked() {
  const at = new WeakMap(); const by = new Map();
  const start = ({ request }) => { at.set(request, performance.now()); };
  const end = ({ request }) => {
    const t0 = at.get(request); if (t0 === undefined) return;
    const agent = String(request.headers['user-agent'] ?? '');
    const who = /Chrome\//.test(agent) ? 'Chrome' : /AppleWebKit\//.test(agent) ? 'app or Safari' : agent.split(/[/ ]/)[0] || 'unnamed';
    const key = `${request.method} ${String(request.url).split('?')[0].replace(/\b[a-z]*[0-9a-f]{12,}\b/g, '<id>')} ${who}`; const ms = performance.now() - t0;
    const x = by.get(key) ?? { asked: key, times: 0, ms: 0, most_ms: 0 }; x.times += 1; x.ms = Math.round(x.ms + ms); x.most_ms = Math.max(x.most_ms, Math.round(ms)); by.set(key, x);
  };
  subscribe(START, start); subscribe(END, end);
  return () => { unsubscribe(START, start); unsubscribe(END, end); return [...by.values()].sort((a, b) => b.ms - a.ms); };
}

export function busyOnSignal({ dataDir, log = () => {}, ms = 10000, signal = 'SIGINFO' }) {
  let on = false;
  const write = async () => {
    if (on) return; on = true;
    const session = new Session(); const asked = countAsked();
    try {
      session.connect(); await session.post('Profiler.enable'); await session.post('Profiler.start');
      await new Promise((r) => { setTimeout(r, ms).unref?.(); });
      const { profile } = await session.post('Profiler.stop');
      const file = path.join(dataDir, 'work', `busy-${new Date().toISOString().replace(/[:.]/g, '-')}.cpuprofile`);
      fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(profile), { mode: 0o600 });
      fs.writeFileSync(file.replace(/cpuprofile$/, 'asked.json'), JSON.stringify(asked(), null, 1), { mode: 0o600 });
      log(`what cut0 was busy with is in ${file}`);
    } catch (e) { log(`what cut0 is busy with could not be written down: ${e.message}`); } finally { asked(); session.disconnect(); on = false; }
  };
  process.on(signal, write);
  return () => process.off(signal, write);
}
