// Looks for clocks that are far off by itself (footage/clock-far.mjs): in a thread, behind the gate for heavy work, as the last of all, and once for what
// there is to go by. A film whose clips have the same times, sound and words as at the last search is not searched again.
import { Worker } from 'node:worker_threads';
import { foundClocks, isDoubtful } from './clock-said.mjs';
import { writeTimes } from './clock-times.mjs';
import { openGate } from './heavy/gate.mjs';
import { madeTables } from './link-verdicts.mjs';

const EVERY_MS = 5 * 60000; const QUIET_MS = 2 * 60000; const THREAD_MS = 20 * 60000; const HEAP_MB = 3072; const AGAIN_MS = 3600000;
const TABLE = 'CREATE TABLE IF NOT EXISTS clock_searches (project TEXT PRIMARY KEY, upto INTEGER NOT NULL, key TEXT NOT NULL, made TEXT NOT NULL, took_ms INTEGER NOT NULL)';
const GOES_BY = ['loudness.momentary', 'speech.text', 'meta.taken', 'meta.camera', 'copy.of', 'sound.speech', 'sound.windows'];

// search: in place of the thread, for a test.
export function createClockWork({ store, heavy = openGate, onMade = () => {}, log = () => {}, everyMs = EVERY_MS, quietMs = QUIET_MS, search: given = null }) {
  const { db } = store; madeTables(store, TABLE); let closed = false; let busy = null; let timer = null; let every = null; const stop = new AbortController(); const failed = new Map();
  const q = { was: db.prepare('SELECT upto, key FROM clock_searches WHERE project = ?'), put: db.prepare('INSERT OR REPLACE INTO clock_searches (project, upto, key, made, took_ms) VALUES (?, ?, ?, ?, ?)'), last: db.prepare(`SELECT max(event) AS event, max(time) AS time FROM observations WHERE project = ? AND extractor != 'cut0.clock' AND name IN (${GOES_BY.map(() => '?').join(', ')})`), act: db.prepare("SELECT max(event) AS event, max(time) AS time FROM clock_acts WHERE project = ? AND actor_type = 'owner'") };
  // The newest of what a search goes by, and of what the owner said.
  const last = (project) => { const [a, b] = [q.last.get(project, ...GOES_BY), q.act.get(project)]; return a.event !== null && b.event > a.event ? b : a; };
  // What the thread found, or null where nothing is new. It ends with the daemon.
  const search = (project, was) => new Promise((resolve, reject) => {
    const w = new Worker(new URL('./clock-worker.mjs', import.meta.url), { workerData: { file: db.location(), project, was }, resourceLimits: { maxOldGenerationSizeMb: HEAP_MB } }); let late = null;
    const end = (go, v) => { clearTimeout(late); stop.signal.removeEventListener('abort', gone); w.removeAllListeners(); w.on('error', () => {}); w.terminate().then(() => go(v)); }; const gone = () => end(resolve, null); if (stop.signal.aborted) { gone(); return; }
    stop.signal.addEventListener('abort', gone, { once: true }); late = setTimeout(() => end(reject, new Error('it took too long')), THREAD_MS); late.unref?.();
    w.once('message', (m) => (m.error ? end(reject, new Error(m.error)) : end(resolve, m))); w.once('error', (e) => end(reject, e)); w.once('exit', (code) => end(reject, new Error(`the thread ended with ${code}`)));
  });
  const ask = (project, was) => heavy.run({ kind: 'looking for clocks that are off', back: true, yields: true, film: project }, () => (given ?? search)(project, was)); const inAll = (r) => r.cameras.reduce((n, c) => n + c.settings.reduce((k, s) => k + s.pairs, 0), 0);
  // An answer stays for as long as nothing new comes. One that is to be doubted is asked for once more, and of two that differ the one that found more stands.
  async function answer(project, was) {
    const got = await ask(project, was); if (!got || closed || got.same || !isDoubtful(store, project, got.cameras)) return got; const again = await ask(project, null); if (!again || JSON.stringify(again.cameras) === JSON.stringify(got.cameras)) return again;
    log(`two searches for the clocks of ${project} differ: ${inAll(got)} pairs at first and ${inAll(again)} when asked again`); return inAll(again) >= inAll(got) ? again : got;
  }
  // One film, now. Gives how many clips have another time since.
  async function look(project) {
    const upto = last(project).event ?? 0; const was = q.was.get(project); const began = performance.now(); const got = await answer(project, was?.key ?? null); if (!got || closed) return 0;
    if (!got.same) foundClocks(store, project, got.cameras); const moved = await writeTimes(store, project); if (closed) return moved; q.put.run(project, upto, got.key, new Date().toISOString(), Math.round(performance.now() - began)); if (moved) onMade(project); return moved;
  }
  async function all() {
    for (const { id } of store.listProjects()) {
      if (closed) return; const at = last(id); if (at.event === null || (q.was.get(id)?.upto ?? -1) >= at.event || Date.now() - Date.parse(at.time) < quietMs || Date.now() - (failed.get(id) ?? 0) < AGAIN_MS) continue;
      try { await look(id); failed.delete(id); } catch (e) { if (closed || e?.name === 'AbortError') return; failed.set(id, Date.now()); log(`the clocks of ${id} could not be looked at: ${String(e?.message ?? e).split('\n')[0].slice(0, 200)}`); }
    }
  }
  const go = () => { busy ??= all().catch((e) => log(`the clocks could not be looked at: ${e?.message ?? e}`)).finally(() => { busy = null; }); return busy; };
  return {
    look,
    ahead(ms = 30000) { if (closed || every) return; timer = setTimeout(go, ms); timer.unref?.(); every = setInterval(go, everyMs); every.unref?.(); },
    async close() { closed = true; stop.abort(); clearTimeout(timer); clearInterval(every); await busy?.catch(() => {}); },
  };
}
