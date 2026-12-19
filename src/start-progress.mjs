// A start that has to read all of the log says what it is at and how far it is: in cut0's own log file,
// and in the data folder's note (folder-lock.mjs), where whoever waits for it looks. A start that is
// over before anybody would ask says nothing.
const DOING = {
  check: ['It checks that its log is whole', 'events'],
  compare: ['It compares its tables with its log', 'tables'],
  build: ['It builds its tables from its log', 'events'],
  order: ['It puts its tables in order', 'steps'],
};
const num = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ',');
const seconds = (ms) => { const s = Math.round(ms / 1000); return s < 120 ? `${s} seconds` : `${Math.round(s / 60)} minutes`; };

// The one line of it, as it stands in the note.
export const doingLine = (what, done = null, total = null) => `${DOING[what][0]}${done !== null && total ? `: ${num(Math.min(done, total))} of ${num(total)} ${DOING[what][1]}` : ''}.`;
// What a note may say of it: a line like the ones above and nothing else.
export const DOING_LINE = /^It [a-z ]{5,60}(: [\d,]{1,20} of [\d,]{1,20} (events|tables|steps))?\.$/;

// What a start says on its port: the whole line, and whether a text is such a line (null when it is not).
const STARTING = 'cut0 is still starting.';
export const startingSays = (now) => (now ? `${STARTING} ${doingLine(...now)}` : STARTING);
export const startingLine = (text) => (text === STARTING || (typeof text === 'string' && text.startsWith(`${STARTING} `) && DOING_LINE.test(text.slice(STARTING.length + 1))) ? text : null);

// say(o) writes the note, log the log file. step(what, done, total) is called as often as is handy.
export function startMeter({ say, log, now = Date.now, afterMs = 1500, noteMs = 500, logMs = 10000 }) {
  const t0 = now();
  let noted = -Infinity;
  let logged = -Infinity;
  let last = null;
  return {
    step(what, done = null, total = null) {
      const t = now();
      if (t - t0 < afterMs) return;
      const line = doingLine(what, done, total);
      if (what !== last || t - noted >= noteMs) { noted = t; say({ doing: line }); }
      if (what !== last || t - logged >= logMs) { logged = t; log(`cut0 is still starting. ${line}`); }
      last = what;
    },
    end() {
      if (last === null) return;
      say({ doing: null });
      log(`cut0 has read its log, in ${seconds(now() - t0)}.`);
    },
  };
}
