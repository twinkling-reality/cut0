// What cut0 kit says when a list has changed in more than was said with --declared: each change nobody said, with what it was
// and what it is now, and the very words that would be taken, so that one more try is enough. The changes come first: what was
// not meant is put back in the list, and only what was meant is said.
import { saidOf } from '../changed-places.mjs';
import { undeclaredLine } from '../sent-compare.mjs';
import { listKey } from '../work-folders/version-file.mjs';

const MOST = 8;
// What was said within so many seconds of another change grows to it; one that lies further off is said on its own.
const GROWS_S = 1;

// The stretches to say, as [{ part, from_frame, to_frame }] in the order they were said, with the least that has to be added.
export function enough(diff, declared, { startOf = () => 0, fps = 30 } = {}) {
  const out = declared.map((d) => ({ ...d }));
  for (const ch of diff.undeclared_changes) {
    if (ch.kind === 'credits_photo') { if (!out.some((d) => d.kind === 'credits_photos')) out.push({ kind: 'credits_photos' }); continue; }
    for (const [from, to] of ch.places ?? [ch.changed ?? [ch.rec_in ?? 0, ch.rec_out ?? 0]]) {
      const isPart = (name) => listKey(name) === listKey(ch.part);
      const near = out.map((d) => [d, saidOf([d], isPart, startOf(ch.part))[0]]).filter(([, at]) => at && at[0] <= to + GROWS_S * fps && at[1] >= from - GROWS_S * fps).sort((x, y) => Math.abs(x[1][0] - from) - Math.abs(y[1][0] - from))[0];
      // One said without a part is of the film, and may go on into another part: it stays that.
      if (near) { const [d, at] = near; const by = d.part ? 0 : startOf(ch.part); Object.assign(d, { ...(d.part ? { part: ch.part } : {}), from_frame: Math.min(at[0], from) + by, to_frame: Math.max(at[1], to) + by }); } else out.push({ part: ch.part, from_frame: from, to_frame: to });
    }
  }
  // Two of one part that have grown together are one.
  const kept = [];
  for (const d of out) {
    const same = d.part && kept.find((x) => x.part && listKey(x.part) === listKey(d.part) && x.from_frame <= d.to_frame && x.to_frame >= d.from_frame);
    if (same) { same.from_frame = Math.min(same.from_frame, d.from_frame); same.to_frame = Math.max(same.to_frame, d.to_frame); } else kept.push(d);
  }
  return kept;
}

// The same as --declared takes it.
export const asDeclared = (said) => said.map((d) => (/^credits_photos?$/.test(d.kind ?? '') ? 'credits_photos' : d.part && !d.from_frame && !Number.isFinite(d.to_frame) ? d.part : `${d.part ? `${d.part}:` : ''}${d.from_frame}-${d.to_frame}`)).join(',');

const secondsOf = (said, fps) => said.reduce((n, d) => n + (Number.isFinite(d.to_frame) ? (d.to_frame - d.from_frame) / fps : 0), 0);
export function refusal(diff, declared, { startOf, fps = 30, where = null } = {}) {
  const all = diff.undeclared_changes;
  const say = enough(diff, declared, { startOf, fps });
  const more = secondsOf(say, fps) - secondsOf(declared, fps);
  return [
    `Nothing was made: ${all.length === 1 ? 'one thing has' : `${all.length} things have`} changed since ${diff.prev} that you did not say.`,
    ...all.slice(0, MOST).map((ch) => `- ${undeclaredLine(ch)}`),
    ...(all.length > MOST ? [`- and ${all.length - MOST} more`] : []),
    `Look at each first. What you did not mean, put back as it is in ${where ?? `the lists of ${diff.prev}`}. If you meant all of it, say it like this${more >= 1 ? `, ${more.toFixed(1)} s more than you said` : ''}:`,
    `--declared "${asDeclared(say)}"`,
  ].join('\n');
}

// Where much more was said than has changed, what did change, so that the next time only that is said: the person is told of
// what was said. null where the two are about as long.
export function saidTooMuch(diff, declared, { startOf = () => 0, fps = 30, lengthOf = () => 0 } = {}) {
  if (!declared?.length) return null;
  const all = [...diff.shot_changes, ...(diff.piece_changes ?? [])].filter((ch) => ch.changed);
  const parts = [...new Set(all.map((ch) => ch.part))];
  let [said, changed] = [0, 0]; const say = [];
  for (const part of parts) {
    const of = saidOf(declared, (name) => listKey(name) === listKey(part), startOf(part)).map(([a, b]) => [Math.max(0, a), Math.min(b, lengthOf(part))]);
    const at = saidOf(all.filter((ch) => ch.part === part).flatMap((ch) => (ch.places ?? [ch.changed]).map(([from_frame, to_frame]) => ({ part, from_frame, to_frame }))), () => true);
    said += of.reduce((n, [a, b]) => n + Math.max(0, b - a), 0); changed += at.reduce((n, [a, b]) => n + b - a, 0);
    say.push(...at.map(([from_frame, to_frame]) => ({ part, from_frame, to_frame })));
  }
  if (say.length > 12 || said < changed * 2 || said - changed < 10 * fps) return null;
  return `You said ${Math.round(said / fps)} s of it; what changed is ${(changed / fps).toFixed(1)} s: ${asDeclared(say)}. Say no more than that.`;
}
