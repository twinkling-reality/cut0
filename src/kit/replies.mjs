// What an agent replies to what the person said of a cut, one plain sentence each: what is there now, or why it was left as it was. It is kept
// beside the cut that answers them (SENT.json). The person reads it on the Film page under their own words, and the comment is open no longer.
import fs from 'node:fs';
import path from 'node:path';
import { formatClock } from '../clock.mjs';
import { notesOfProject } from '../notes.mjs';
import { singleLine } from '../refusal.mjs';
import { parseTimecode } from '../timecode.mjs';
import { SENT_NOTE } from '../work-folders/project-format.mjs';

export const REPLIES_ARE = 'Replies are a list like [{"note":"t397","at":"0:31","text":"The lake with the big rocks is there instead."}].';
const isComment = (p, project) => p?.project === project && ['owner', 'relayed'].includes(p.voice) && p.kind !== 'reversal';

// As they are given, [{ note, at?, text }], as [{ note, text, at_s }]. at_s: where it is in the cut, null where that is not said. long_s: how
// long the cut is, where that is known. nothing: what did not happen where one of them is wrong.
export function repliesOf(raw, { store, project, long_s = null, nothing = 'Nothing was sent.' }) {
  const no = (why) => { throw new Error(`${why} ${nothing}`); };
  if (!Array.isArray(raw)) no(REPLIES_ARE);
  return raw.map((r) => {
    const note = singleLine(r?.note);
    if (!note) no(`Each reply names the comment it is to. ${REPLIES_ARE}`);
    if (store && !isComment(store.getPrecedent(note), project)) no(`${note} is no comment of this film.`);
    const text = singleLine(r.text);
    if (!text) no(`The reply to ${note} has no words.`);
    let at_s = null;
    if (r.at !== undefined && r.at !== null) try { at_s = parseTimecode(r.at).s; } catch { no(`The reply to ${note} gives ${JSON.stringify(r.at)} as its time. Write it like "0:31".`); }
    if (at_s !== null && long_s && at_s >= long_s) no(`The reply to ${note} gives ${JSON.stringify(r.at)} as its time, and the cut is ${formatClock(long_s, { hours: true, floor: true })} long.`);
    return { note, text, at_s };
  });
}

// Those a cut has, and in the place of an earlier one to the same comment what is said now.
export const withReplies = (had, given) => [...new Map([...(had ?? []), ...given].map((r) => [r.note, r])).values()];

// More of them for a cut that is there (dir: its folder). Written beside it first, so that cut0 never reads half of it.
export function keepReplies(dir, given) {
  const file = path.join(dir, SENT_NOTE); const note = JSON.parse(fs.readFileSync(file, 'utf8')); const half = path.join(dir, `.${SENT_NOTE}.new`);
  fs.writeFileSync(half, `${JSON.stringify({ ...note, replies: withReplies(note.replies, given) }, null, 2)}\n`); fs.renameSync(half, file);
}

// What they said of a cut and nobody replied to, [{ note, cut, at, text }]. What they keep to themselves comes without its words.
export const withoutReply = (store, project, cut) => notesOfProject(store, project, { status: 'open' }).notes.filter((n) => n.written_on?.cut === cut).map((n) => ({ note: n.id, cut, at: n.written_on.at, text: n.class === 'P' ? null : n.text }));
// And the line that says so. how: what to do about it.
export const withoutReplyLine = (open, how) => (open.length ? `${open.length} ${open.length === 1 ? 'comment' : 'comments'} on ${open[0].cut} ${open.length === 1 ? 'has' : 'have'} no reply: ${open.map((n) => n.note).join(', ')}. ${how} to say what became of ${open.length === 1 ? 'it' : 'them'}.` : null);
