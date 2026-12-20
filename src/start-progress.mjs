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

// How far a start is for a page, as one count of the records that only grows: it goes through them to
// check them and once more to build its tables, and the two short passes are by tables and steps. Each
// takes its share of the whole here, in the order a start goes. step is told each one, so that the number of
// records is known to whoever asks later; text() is null until it is.
const SHARE = { check: [0, 0.45], compare: [0.45, 0.5], build: [0.5, 0.95], order: [0.95, 1] };
export function recordsCount() {
  let most = 0;
  let all = 0;
  return {
    step(what, done = null, total = null) {
      if (total && DOING[what][1] === 'events') all = Math.max(all, total);
      const [from, to] = SHARE[what];
      most = Math.max(most, from + (to - from) * (total ? Math.min(1, done / total) : 0));
    },
    text: () => (all ? `${num(Math.round(all * most))} of ${num(all)}` : null),
  };
}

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
