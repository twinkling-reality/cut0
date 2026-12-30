// How much of a film a search of its footage looked through, and where to look next. "Nothing found" says
// little on its own: a clip may not be read yet, or what is said may not be shared. Both lines are made from
// the film, the owner's switches and the shape of the question, never from what is kept back.
import { leftOutLine, notSearched } from '../not-searched.mjs';
import { SPEECH_SWITCH } from '../speech-switch.mjs';
import { NOT_NOBODY, wordsByClip } from '../words-read.mjs';

const LAYERS = ['vision', 'vlm', 'sound', 'speech', 'music'];
const clipsOf = (n) => `${n} clip${n === 1 ? '' : 's'}`;
// Photographs have no length.
const lasting = (s) => (s > 0 ? ` (${lengthOf(s)})` : '');
export function lengthOf(s) {
  const [n, unit] = s >= 3600 ? [Math.round(s / 360) / 10, 'hour'] : s >= 60 ? [Math.round(s / 60), 'minute'] : [Math.round(s), 'second'];
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
}

// Fewer shots than this is little: the answer says then what could not be looked at.
export const LITTLE = 3;
// Where fewer than so many fit all of it, up to so many that have only a part of it are given beside them.
export const NEAR = 5;

// clips: as the film's profiles give them, so a clip that is held back is in no count. described: whether a
// clip is described in words. layers: what had to be read of a clip for it to be looked through. hasFile:
// whether a clip has a file on this Mac; one known from a library alone is never going to be read. lost: whether what is seen in
// it could not be looked at (not-looked.mjs), whatever else was read of it.
export function coverageOf(clips, described, { layers = LAYERS, hasFile = () => true, lost = () => false } = {}) {
  const out = { read: 0, read_s: 0, described: 0, unread: 0, unread_s: 0, fileless: 0, lost: 0 };
  for (const c of clips) {
    const s = c.asset.type === 'image' ? 0 : Number(c.asset.duration) || 0;
    const told = described(c);
    if (!told && lost(c)) out.lost += 1;
    else if (told || layers.some((l) => c.analyzers[l])) { out.read += 1; out.read_s += s; if (told) out.described += 1; } else if (!hasFile(c)) out.fileless += 1; else { out.unread += 1; out.unread_s += s; }
  }
  return out;
}

// off: what the search covers and may not read, as not-searched.mjs names it, where no other line of the
// answer says it. finding: a folder of the film is still gone through, so that a film without clips may have many
// and one with clips more. strange: the clip that was asked for is not in the film.
export const MORE_COME = 'cut0 is still finding clips in a folder of this film, so more may come.';
const FINDING = 'Nothing was looked through: cut0 is still finding the clips in the folder of this film.';
// lost: the line that says how many could not be looked at, and why.
export function lookedLine(c, { off = [], because = null, finding = false, strange = false, lost = null } = {}) {
  const only = c.read - c.described;
  const how = !c.described ? ', by what was recognised in them alone: none is described in words'
    : only ? `: ${c.described} described in words, ${only} only by what was recognised in ${only === 1 ? 'it' : 'them'}` : c.read === 1 ? ', described in words' : ', each described in words';
  const read = c.read ? `Looked through ${clipsOf(c.read)}${lasting(c.read_s)}${how}.`
    : c.unread || c.fileless || c.lost ? 'Nothing was looked through.' : strange ? 'That clip is not in this film.' : finding ? FINDING : 'This film has no clips yet.';
  const left = c.unread ? `${c.read ? `${c.unread} more` : c.unread} clip${c.unread === 1 ? '' : 's'}${lasting(c.unread_s)} ${c.unread === 1 ? 'is' : 'are'} not read yet.` : null;
  const apart = c.fileless ? `${c.read || c.unread ? `${c.fileless} more` : c.fileless} ${c.fileless === 1 ? 'is' : 'are'} known from a library only and cannot be read.` : null;
  const more = finding && read !== FINDING ? MORE_COME : null;
  return [read, left, lost, apart, more, notSearched(off.filter((w) => w !== 'faces'), { because }), off.includes('faces') ? leftOutLine(['faces']) : null].filter(Boolean).join(' ');
}

// Where the pictures themselves can be searched: the clips that cannot be found that way, and why. soon: how
// many nobody looked at yet; lost: how many could not be looked at, with why; fileless: how many have no file on this Mac.
export function picturesLine({ soon, fileless, lost = [] }) {
  const failed = lost.reduce((n, [k]) => n + k, 0);
  if (!soon && !fileless && !failed) return null;
  const why = [[soon, 'not done yet'], ...lost.map(([n, said]) => [n, `could not be looked at (${said})`]), [fileless, `known from a library only, with no file of ${fileless === 1 ? 'its' : 'their'} own`]].filter(([n]) => n);
  return `${clipsOf(soon + fileless + failed)} cannot be searched by picture: ${why.map(([n, said]) => (why.length > 1 ? `${n} ${said}` : said)).join(', ')}.`;
}
// And how many can, for a search of the pictures. begun: of how many of them only the first pictures were looked at.
// coming: whether cut0 is going to look at more, so that what is not found now may be found later.
export function seenLine(n, { begun = 0, left = null, coming = false } = {}) {
  const read = n ? `Looked through the pictures of ${clipsOf(n)}${begun ? `, ${begun === n ? 'the first ones of each alone' : `of ${begun} the first ones alone`}` : ''}.` : 'No pictures were looked through.';
  return [read, left, coming ? 'cut0 goes on looking at them: what is not here now may be found later, or in words (q).' : null].filter(Boolean).join(' ');
}

// How much of what is said was read: of a clip where cut0 listened to it, also where nobody talks in it (words-read.mjs).
// That something else was read of it, its pictures for one, says nothing of that.
export function heardOf(store, project, clips, among = () => true) {
  const states = wordsByClip(store, project); const state = (c) => states.get(c.asset.id)?.state; const of = [...clips].filter((c) => c.asset.type !== 'image' && among(c));
  return { ...coverageOf(of.filter((c) => state(c) !== 'failed'), (c) => !['not_read', 'no_file'].includes(state(c)), { layers: [], hasFile: (c) => state(c) !== 'no_file' }), failed: of.filter((c) => state(c) === 'failed').length };
}

// The same for a question about what people say alone. shared: whether this chat may read it.
export function heardLine(c, shared, { finding = false } = {}) {
  const all = c.read + c.unread;
  if (finding && !all) return FINDING;
  const more = finding ? ` ${MORE_COME}` : '';
  if (!shared) return `None of the ${clipsOf(all)}${lasting(c.read_s + c.unread_s)} was looked through: the question is about what people say.${more}`;
  const left = c.unread ? ` What is said in ${c.unread} more${lasting(c.unread_s)} is not read yet, ${NOT_NOBODY} in ${c.unread === 1 ? 'it' : 'them'}.` : '';
  const failed = c.failed ? ` In ${c.failed} it could not be read.` : '';
  return `Looked through what is said in ${clipsOf(c.read)}${lasting(c.read_s)}.${left}${failed}${more}`;
}

// What is over in a moment may lie between two stills, and then no search finds it. clips: how many a model described from stills that stand further apart than a fall
// lasts, and nobody looked at; apart_s: how far apart those are.
export const A_MOMENT_S = 1.5;
export function shortEventsLine({ clips, apart_s }, owner = false) {
  const [is, was, them] = clips === 1 ? ['is', 'was', 'it'] : ['are', 'were', 'them'];
  return `Short events may be missed: ${clipsOf(clips)} ${owner ? `${is} known from stills about ${apart_s} s apart` : `${was} described from stills about ${apart_s} s apart, and nobody looked at ${them}`}.`;
}
export const LOOK_AT_THEM = 'Next: look at them once, and every search finds what happens in them: with a shell, cut0 kit look; else the tool look_at_happenings.';

export const NOTHING = 'Nothing fits among what was looked through, which does not say that there is none.';

// The one step that could still find it. ways: in how many ways it was asked for; conditions: what else the
// clip had to be; pictures: whether pictures can be searched by words here; speech: whether the owner could
// share what is said with this chat.
export function nextStep(project, { ways = 0, conditions = [], pictures = false, coverage, speech = false, finding = false }) {
  // Where nothing was read yet, no other words find it.
  if (!coverage.read && (coverage.unread || finding)) return `Next: ask again when the clips are ${coverage.unread ? 'read' : 'found'}: cut0://project/${project} says how far cut0 is.`;
  if (conditions.length) return `Next: ask again with one condition less (${conditions.join(', ')}).`;
  if (ways === 1) return `Next: say it 3 to 5 ways, by what one sees and hears of it and not by its name alone: find {"project": "${project}", "phrasings": ["...", "..."]}.`;
  if (pictures) return `Next: search the pictures themselves by what one sees: cut0://footage/${project}?visual_q=<words>.`;
  if (coverage.unread) return `Next: ask again when the clips that are left are read: cut0://project/${project} says how far cut0 is.`;
  if (speech) return `Next: it may only be spoken of. Ask the owner to share what is said: in cut0, ${SPEECH_SWITCH}.`;
  return `Next: look through the clips in the order they were filmed: cut0://footage/${project}?view=clips&sort=time.`;
}
