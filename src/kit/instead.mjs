// A cut that went out too early, and the one that takes its place under the same name (`cut0 kit send --instead`): only the
// last one sent, and only while they have neither watched it nor said anything of it, since what is said and liked is held by
// the name and the time. The lists of the first stay in sent/.before/, and cut0's log has both.
import fs from 'node:fs';
import path from 'node:path';
import { touchedCut } from '../cut-opened.mjs';
import { momentIn } from '../film-notes.mjs';

export const BEFORE = '.before';

// Why a cut that was sent cannot be sent anew under its name, or null.
export function whyNot(name, { sent, store, project }) {
  if (sent.last_sent !== name) return `${name} is not the last one you sent: ${sent.last_sent} is.`;
  return store && project ? touchedCut(store, project, name, sent.films?.find((f) => f.name === name)?.note.date) : null;
}

// Why this one is not made: `given`, that it is to take the place of the first; `no`, as whyNot says it.
export function wasSent(name, given, no) {
  if (given) return `${no} Nothing was made. Give this cut a name of its own.`;
  return `${name} was sent already, with other shots. ${no ? `${no} ` : ''}Give this cut another name.${no ? '' : ` Or, if ${name} went out too early and they have not watched it, send this one with --instead: it takes the place of ${name}.`}`;
}

// Its folder out of the way: { rel }, where its lists are now.
export function putAway(dir) {
  const under = path.join(path.dirname(dir), BEFORE);
  fs.mkdirSync(under, { recursive: true });
  let n = 1;
  while (fs.existsSync(path.join(under, `${path.basename(dir)}-${n}`))) n++;
  const to = path.join(under, `${path.basename(dir)}-${n}`);
  fs.renameSync(dir, to);
  return to;
}

// What was given with the first by its clock, at the same moments of this one: was and now as readSentFilmTimeline gives them.
export function sameMoments(was, now, { replies = [], set_ups = null }) {
  const at = (s) => (s === null ? null : momentIn(was, now, s));
  return {
    replies: replies.map((r) => ({ ...r, at_s: at(r.at_s)?.at_s ?? null })),
    set_ups: set_ups?.flatMap(({ at_s, back_s, how, ...x }) => {
      const [first, back] = [at(at_s), at(back_s)];
      return first?.shot ? [{ ...x, at_s: first.at_s, back_s: back?.shot ? back.at_s : null, ...(how && back?.shot ? { how } : {}) }] : [];
    }) ?? null,
  };
}
