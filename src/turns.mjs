// A long read lets everybody else in between its steps. One of them goes on at a time: were several let go at once, their steps would add up to one long one.
// later: a read nobody waits for goes on only while no other has a step left.
const waiting = []; const behind = []; let going = false;
function next() {
  const go = waiting.shift() ?? behind.shift(); go?.();
  // What went on asks for its next turn before this looks who is there.
  Promise.resolve().then(() => { setImmediate(() => { if (waiting.length || behind.length) next(); else going = false; }); });
}
export const turn = (later = false) => new Promise((go) => { (later ? behind : waiting).push(go); if (!going) { going = true; setImmediate(next); } });
