// What stands beside the clip in hand on Footage (library.js): what it is called, and what is known of it in a few rows, each a word
// and what it says. Only what a person decides by: who is in it, what is said, how it sounds, whether the film has it, whether it was
// watched or only described from stills, when and with what it was filmed, and its file. A sound the recogniser is not sure of (under
// SURE) is left out, and what the picture shows by itself comes only where all that is known is asked for. How the knowing was
// counted (known.mjs) is for an agent and stands nowhere here.
//
//   ownName(clip)                          the name that says something, else null
//   titleOf(clip, look)                    { name, says, number }: what stands over it, what happens in it where that is not the name
//                                          already, and whether the name is only its number
//   clipFacts(clip, rec, { open, over, parts, film })
//                                          { notes: [[id, text]], rows: [{ id, name, value }] }, value a text, or for `said`
//                                          { lines: [{ text, unsure }], partly } and for `used` what parts() gives
//   obsOf(rec)                             { one(name), all(name) } of a record's observations
import { calledOf, nameOf, nameOfParts, withoutEnding } from './clip-name.js';
import { plainLabels, whoIs } from './label-words.js';
import { onClip } from './on-clip.js';

// How sure a sound has to be to be said. Of two thousand real clips nearly every fifth sound named was one that could hardly be there
// (hens in a city, a trombone in a car); from here on it is one in thirteen.
const SURE = 0.3;
const SOUNDS = 3;
const PEOPLE = 4;
const THINGS = 6;
// Integrated loudness (LUFS) under QUIET_BELOW reads as quiet, over LOUD_ABOVE as loud; the median change from frame to frame
// (motion.summary) under HELD_BELOW as a camera held still. The daemon gives no such cut of its own.
const HELD_BELOW = 2;
const QUIET_BELOW = -32;
const LOUD_ABOVE = -18;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const time = (t) => { const s = Math.max(0, Math.round(Number(t) || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
export const dayName = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d ?? '')); return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : null; };
export const dayTime = (t) => { const at = /T(\d{2}:\d{2})/.exec(String(t?.time ?? ''))?.[1]; return `${dayName(t?.day ?? t?.time)}${at ? `, ${at}` : ''}`; };
const first = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
export const isPhoto = (c) => c.type === 'image' && !(Number(c.duration) > 0);

// ---------- what it is called ----------

// A name somebody gave it or its file, or the place and the person by name. What the recogniser sees is in small letters, and a name
// is not.
export function ownName(c) {
  const name = calledOf(c); if (!name || c.label_source !== 'analysis') return name;
  const { where, who } = c.label_parts ?? {};
  return nameOfParts({ where: where && !/^\p{Ll}/u.test(where) ? where : null, who: who && !/^\d+ (person|people)$/.test(who) ? who : null }) || null;
}
// What the picture shows, where cut0 was sure of it. How many people and which day have their own rows.
const seenIn = (c) => (c.label_source === 'analysis' ? nameOfParts({ what: c.label_parts?.what, where: c.label_parts?.where }) || null : null);
// What somebody called it, else what happens in it, else what is in it, else its number.
export function titleOf(c, look) {
  if (c.held === 'held') return { name: nameOf(c), says: null, number: false };
  const says = first(String(look?.what ?? '').trim()) || null;
  const name = ownName(c);
  if (name) return { name, says: says && says.toLowerCase() !== name.toLowerCase() ? says : null, number: false };
  const other = says ?? seenIn(c);
  return other ? { name: other, says: null, number: false } : c.number ? { name: `Clip ${c.number}`, says: null, number: true } : { name: nameOf(c), says: null, number: false };
}

// ---------- what is known of it ----------

// What the record holds, by observation name (the newest of each), and each name's list.
export function obsOf(rec) {
  const one = new Map();
  const all = new Map();
  for (const o of rec?.observations ?? []) {
    if (!all.has(o.name)) all.set(o.name, []);
    all.get(o.name).push(o);
    one.set(o.name, o);
  }
  return { one: (n) => one.get(n)?.value ?? null, all: (n) => all.get(n) ?? [] };
}

// What is in it, each thing once: a decorative plant is a plant.
function thingsIn(o) {
  const all = plainLabels((o.one('vision.labels')?.labels ?? []).map((l) => (Array.isArray(l) ? l[0] : l)));
  return all.filter((x) => !all.some((y) => y !== x && x.endsWith(` ${y}`)));
}

// Who is in it, by the word the Breakdown and an agent have for them, those cut0 is not sure of last; then how many more there are
// at once than are named, and how many only pass by. Where none is known by name or number, how many there are.
function peopleOf(rec, o) {
  const most = Number(o.one('vision.people')?.max) || 0;
  const all = rec?.who ?? [];
  const there = all.filter((x) => !x.passing).sort((a, b) => !!a.likely - !!b.likely);
  const by = all.length - there.length;
  if (!there.length) return [most > 0 && !by ? String(most) : null, by && `${by} passing by`].filter(Boolean).join(', ');
  const more = Math.max(0, there.length - PEOPLE) + Math.max(0, most - there.length);
  return [...there.slice(0, PEOPLE).map((x) => `${x.likely ? 'likely ' : ''}${whoIs(x)}`), more && `${more} more`, by && `${by} passing by`].filter(Boolean).join(', ');
}

// Why nothing stands there that is said in it.
const wordless = ({ words, hold } = {}) => ({ not_read: 'Not read yet', failed: `Could not be read: ${words?.why}`, ...(hold ? {} : { nobody: 'Nobody talks', unclear: 'A voice, no clear words' }) })[words?.state] ?? null;

// The sounds that are sure, most sure first. That somebody talks stands in the row over it.
function soundOf(o, talks) {
  const labels = (o.one('sound.labels')?.labels ?? []).filter((l) => !Array.isArray(l) || !(Number(l[1]) < SURE)).map((l) => (Array.isArray(l) ? l[0] : l)).filter((l) => !(talks && l === 'speech'));
  const lufs = Number(o.one('loudness.summary')?.integrated ?? NaN);
  return [...plainLabels(labels).slice(0, SOUNDS), lufs < QUIET_BELOW && 'quiet', lufs > LOUD_ABOVE && 'loud'].filter(Boolean).join(', ');
}

// Whether anybody saw it move: the person, an agent or a model, or nobody yet.
const watchedOf = (k) => (!k || k.sound || k.motion === 'photo' ? null : k.person ? 'By you' : k.watched_by_agent ? 'By an agent' : k.motion === 'seen' ? 'Yes' : k.motion === 'partly' ? 'In part' : k.stills ? 'Not yet, described from stills' : 'Not yet');

// What of the file cannot be read, and what puts it right (damaged.mjs).
const damageSaid = (x) => `The file is damaged: ${x.all ? `no ${x.all} can be read` : `no picture ${x.spans.slice(0, 2).map(([a, b]) => `from ${time(a)} to ${time(Math.ceil(b))}`).join(', ')}${x.spans.length > 2 ? ` and ${x.spans.length - 2} more times` : ''}`}. Fetch the file again and put it in its place.`;
// As Finder says a size: 1000 to the step, one place after the point from a million bytes on.
const sizeOf = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : n < 1e9 ? `${Math.round(n / 1e5) / 10} MB` : `${Math.round(n / 1e7) / 100} GB`);

// What a person holds back comes first, then what is wrong with its file. Of one held back whole only what says which clip it is.
// `open` is all that is known, `over` what stands over it already, `parts(uses)` the parts of the film it is in, and `film` whether the
// film has any clip yet.
export function clipFacts(c, rec, { open = false, over = null, parts = () => [], film = false } = {}) {
  const o = obsOf(rec);
  const row = (id, name, value) => (value && (!Array.isArray(value) || value.length) ? [{ id, name, value }] : []);
  const taken = rec?.taken ?? o.one('meta.taken');
  const when = dayName(taken?.day ?? taken?.time) ? `${dayTime(taken)}${rec?.clock?.wrote ? ' (Corrected)' : ''}` : null;
  const filmed = row('taken', isPhoto(c) ? 'Taken' : 'Filmed', when);
  const others = c.files.length - 1;
  const copies = row('copies', 'Copies', others > 0 && `${others} more`);
  const held = Array.isArray(rec?.hold) ? rec.hold.map(([a, b]) => `${time(a)} to ${time(Math.ceil(b))}`).join(', ') : 'it';
  const notes = [
    ...(rec?.hold ? [['held', `No agent is told about ${held}`], ...(rec.like ? [['like', `Looks like ${rec.like.name}`]] : [])] : []),
    ...(rec?.damaged ? [['damaged', damageSaid(rec.damaged)]] : []),
  ];
  if (c.held === 'held') {
    const f = rec?.held_file;
    return { notes, rows: rec?.hold ? [...copies, ...row('file', 'File', f && f.name !== nameOf(c) && f.name), ...row('folder', 'Folder', f?.folder), ...row('length', 'Length', Number(c.duration) > 0 && time(c.duration)), ...filmed, ...row('size', 'Size', f?.size > 0 && sizeOf(f.size))] : [] };
  }
  const lines = o.all('speech.text').slice().sort((a, b) => (a.about?.in_s ?? 0) - (b.about?.in_s ?? 0)).map((x) => ({ text: String(x.value?.text ?? '').trim(), unsure: x.unsure ?? null })).filter((x) => x.text);
  const silent = wordless(rec ?? {});
  const motion = Number(o.one('motion.summary')?.median ?? NaN);
  const cam = rec?.camera ?? o.one('meta.camera');
  const camera = [[cam?.make, cam?.model].filter(Boolean).join(' ') || c.device, open && Number.isFinite(motion) && (motion < HELD_BELOW ? 'held still' : 'moving')].filter(Boolean).join(', ');
  const uses = (rec?.film ?? c.film)?.uses ?? [];
  const folders = (c.folders ?? []).map((f) => f.name).join(', ').replace(/, (?=[^,]*$)/, ' and ');
  const file = withoutEnding(c.file_name) || null;
  return { notes, rows: [
    ...row('people', 'People', first(peopleOf(rec, o))),
    ...(lines.length ? row('said', 'Said', { lines, partly: !!rec?.words?.partly }) : row('words', 'Said', silent)),
    ...row('sound', 'Sound', first(soundOf(o, lines.length > 0 || !!silent))),
    ...row('on', 'Overlay', onClip(o.one('clip.marks'))),
    ...(open ? row('seen', 'In View', first(thingsIn(o).slice(0, THINGS).join(', '))) : []),
    ...(uses.length ? row('used', 'In Film', parts(uses)) : row('unused', 'In Film', film && rec && 'Not used')),
    ...row('known', 'Watched', watchedOf(rec?.known)),
    ...filmed,
    ...row('camera', 'Camera', first(camera)),
    ...(file && withoutEnding(over) !== file ? row('from', 'File', folders ? `${file} in ${folders}` : file) : row('from', 'Folder', folders)),
    ...copies,
  ] };
}
