// Whether the tools ingest needs are on this Mac now, asked of `cut0 doctor` (doctor.mjs, only its
// checks in STEP_NEEDS) and kept for a moment, so a page that asks often starts few programs. It is
// asked only when a step failed for one of them: nothing is looked up while nothing is wrong.
//
//   look({ maxAge })   ask again when what is kept is older than maxAge (ms); answers when it is known
//   state(id)          { ready, say, fix } as last seen, or null when it was not asked or could not say
//   doubt(id)          a step just found it missing: what was seen before is dropped
//   raised(why, saw)   whether a step that was stopped at a limit of this Mac may go further now
//   mayWork(id)        whether a step it stopped may work now: the need is there, or it is the
//                      extractor and macOS and the developer tools to build it are there
import { runDoctor } from '../doctor.mjs';
import { NEEDS, needSaid } from '../needs.mjs';

const LIMIT_AT = { 'job-memory': 'job_memory_gb', 'job-time': 'job_minutes' };
// Whether a step that was stopped at a limit may go further by the limits that hold now. The Mac that ran
// short is looked at when the step starts again: it waits until there is memory. Whether it decodes shows then.
export const raisedBy = (limits) => (why, saw) => ['mac-memory', 'mac-pictures', 'mac-busy'].includes(why) || (Number.isFinite(saw?.limit) && limits?.()[LIMIT_AT[why]] > saw.limit);

export function createNeeds({ options, deps = {}, extractor = null, run = runDoctor, ttlMs = 15000, now = Date.now, log = () => {}, limits = null }) {
  let kept = null;
  let at = -Infinity;
  let going = null;
  const of = (id) => {
    const c = kept?.find((x) => x.id === id);
    if (!c || c.timed_out || (c.state !== 'ready' && !c.say)) return null;
    return c.state === 'ready' ? { ready: true, say: null, fix: null } : { ready: false, say: c.say, fix: c.fix };
  };
  const state = (id) => {
    if (!Object.hasOwn(NEEDS, id)) return null;
    if (id !== 'extractor') return of(id);
    // Only a built tool puts right a build that failed. Until then what stops the build is said.
    if (kept?.find((x) => x.id === id)?.found === 'built') return { ready: true, say: null, fix: null };
    const { say, row } = needSaid('extractor');
    for (const need of ['macos', 'tools']) { const s = of(need); if (s && !s.ready) return { ready: false, say, row, fix: s.fix }; }
    return kept ? { ready: false, ...needSaid('extractor', extractor?.failed?.()?.slow ? 'slow' : 'broken') } : null;
  };
  return {
    look({ maxAge = ttlMs } = {}) {
      if (kept && now() - at < maxAge) return Promise.resolve();
      going ??= run({ ...options(), only: 'steps' }, deps)
        .then((r) => { kept = r.checks; at = now(); })
        .catch((e) => { log(`what ingest needs could not be looked up: ${e.message}`); })
        .finally(() => { going = null; });
      return going;
    },
    state,
    raised: raisedBy(limits),
    doubt(id) { if (state(id)?.ready) { kept = null; at = -Infinity; } },
    mayWork(id) {
      if (state(id)?.ready) return true;
      return id === 'extractor' && of('macos')?.ready === true && of('tools')?.ready === true;
    },
  };
}
