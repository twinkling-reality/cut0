// How well footage is known, as marks that say different things and are never made into one number:
//
//   seen in stills         somebody or a model wrote what is in the clip, from stills that stand seconds apart, or from closer ones an agent
//                          who watched it (seenByClip)
//   seen in motion         every place of it where something happens was looked at in motion (seen-moving.mjs)
//   heard clearly          of the lines somebody says, those heard clearly (footage/doubt.mjs), which does not say that the words are right.
//                          In lines and not in clips: a clip with one line lost in the wind and nine clear ones is neither clear nor unsure
//   confirmed by a person  a person, and no agent or model, said what happens in it (happenings/theirs.mjs), or answered what cut0 could
//                          not know of it (clip-questions). Who somebody is says nothing of what happens, and does not count
//
// and a fifth only where there is such a clip, as most films have none:
//
//   watched by an agent    an agent says it watched the clip, and how (watched.mjs). It is no "seen in motion", which is the work of the model on
//                          this Mac, and no word of a person
//
// "950 of 951 looked at" was once taken for "understood", and two films were made of it that fell through: the clips had been
// described from stills, nobody had seen them move, and most of what is said was unsure. So every answer that says how much of a
// film was searched or described says these, each with what it is out of, and what nobody measured is told as that.
//
//   knownOfClip(store, project, asset, reader)   { stills, motion, words, lines?, unsure?, person, watched_by_agent? } of one clip, or null
//   knownOfHappenings(store, project, reader)    Map(a happening's name -> the counts of its clips, with person: whether they said what happens)
//   knownOf(store, project, reader, among)       the counts of these clips (a Set of files), or of the film
//   spokenIn(store, project, reader)             (file) -> where words are heard in it, or null where nobody listened
//   knownLine(counts), clipLine(known), shortLine(counts)   the same in words, for an agent; clipTold(known) in fields; tinyLine(counts) in signs
//
// A clip is one shot with all its other files, as the happenings count them: clips and photos, and no file that is sound alone. One that
// is held back whole is in no count, for the person as well, and of one that is held in part only what is outside of that counts. An
// agent is told how many a person confirmed, and nothing here says what they wrote.
import { OWNER_READER } from './footage/common.mjs';
import { NOT_MEASURED, doubtsOf, unsureOf } from './footage/doubt.mjs';
import { copyIndexOf } from './copies.mjs';
import { groupsOf, readHappenings, seenByClip } from './happenings.mjs';
import { heardRange, overlaps } from './holds.mjs';
import { answeredClips } from './clip-questions/answers.mjs';
import { forgettable } from './newest.mjs';
import { movingByClip } from './seen-moving.mjs';
import { howSaid, watchedByClip } from './watched.mjs';
import { wordsByClip } from './words-read.mjs';

const num = (n) => n.toLocaleString('en-US');

// ---------- the lines of one clip ----------

// How sure what is said in a clip is: { state: 'clear' | 'unsure' | 'not_measured', lines, unsure }. Kept as long as the newest line, the
// newest reading of its sound and what is held back of it are the same. The sound is only read where the line itself does not say it.
const heard = forgettable();
function sureness(store, project, { talk, sound }) {
  let all = heard.get(store); if (!all) heard.set(store, all = new Map()); let doubt = null;
  const lines = store.db.prepare(`SELECT in_s, out_s, json_extract(value, '$.clear.alike') AS alike, json_extract(value, '$.clear.over_db') AS over_db FROM observations WHERE project = ? AND asset = ? AND name = 'speech.text'
    AND run = (SELECT run FROM observations WHERE project = ? AND asset = ? AND name = 'speech.text' ORDER BY event DESC LIMIT 1)`);
  return (asset, partly) => {
    const hold = store.heldOf(asset); const mark = [talk.get(asset), sound.get(asset), partly ? 1 : 0, JSON.stringify(hold ?? null)].join(' '); const key = `${project} ${asset}`; const was = all.get(key); if (was?.mark === mark) return was.value;
    const rows = lines.all(project, asset, project, asset).filter((l) => l.in_s === null || !Array.isArray(hold) || !overlaps(...heardRange('speech.text', l.in_s, l.out_s), hold)); doubt ??= doubtsOf(store, project);
    const why = rows.map((l) => unsureOf(l, l.in_s === null ? null : doubt(asset, l.in_s, l.out_s))); const unsure = why.filter((w) => w && w !== NOT_MEASURED).length;
    const value = { state: partly || unsure ? 'unsure' : why.length && why.every((w) => !w) ? 'clear' : 'not_measured', lines: rows.length, unsure: why.filter(Boolean).length }; all.set(key, { mark, value }); return value;
  };
}
const newest = (store, project, name) => new Map(store.db.prepare('SELECT asset, max(event) AS event FROM observations WHERE project = ? AND name = ? AND asset IS NOT NULL GROUP BY asset').all(project, name).map((r) => [r.asset, r.event]));

// How sure each clip is, a few clips at a time, before all of them are asked for at once.
export function* sureSteps(store, project, reader = OWNER_READER) {
  const talk = newest(store, project, 'speech.text'); yield; const sure = sureness(store, project, { talk, sound: newest(store, project, 'sound.windows') }); const words = wordsByClip(store, project, { owner: !!reader.owner }); let n = 0;
  for (const [asset, w] of words) if (w.state === 'talk') { sure(asset, w.partly); if (++n % 50 === 0) yield; }
}

// ---------- every clip ----------

const MOVED = ['nothing_measured', 'partly', 'seen'];
// What is known of what is said in a clip, where nobody talks in it that anybody could write down.
const WITHOUT = { nobody: 'nobody', no_sound: 'nobody', unclear: 'no_words', not_read: 'not_listened', failed: 'not_readable', no_file: 'not_readable' };

const kept = forgettable();
// { clips: [known], of: Map(file -> known), happenings: Map(id -> { clips, person }) }, made again when the log goes on or cut0 listened on.
function all(store, project, reader) {
  const { happenings } = readHappenings(store, project, reader); const words = wordsByClip(store, project, { owner: !!reader.owner }); const hash = store.head?.()?.hash ?? null;
  const was = kept.get(happenings); if (was && was.words === words && was.hash === hash && hash !== null) return was;
  const seen = seenByClip(store, project, reader); const moved = movingByClip(store, project); const files = new Map(groupsOf(store, project).items.map((x) => [x.id, x.files])); const talk = newest(store, project, 'speech.text');
  const sure = sureness(store, project, { talk, sound: newest(store, project, 'sound.windows') }); const answered = answeredClips(store); const watched = watchedByClip(store, project, reader); const out = { words, hash, clips: [], of: new Map(), happenings: new Map(), sure };
  for (const h of happenings) {
    const mine = [];
    for (const c of h.clips) {
      if (c.held === 'held') continue; const its = files.get(c.asset) ?? [c.asset]; const by = its.map((f) => watched.get(f)).find(Boolean); const best = Math.max(-1, ...its.map((f) => MOVED.indexOf(moved.get(f)?.state)));
      const k = {
        asset: c.asset, stills: seen.has(c.asset), motion: c.photo ? 'photo' : MOVED[best] ?? 'not_looked', ...(c.photo ? { words: 'photo' } : wordsKnown(its, words, sure)),
        person: (c.by === 'person' && !!c.what) || its.some((f) => h.raw.confirmed.has(f) || answered.has(f)), ...(by ? { watched_by_agent: by.how ?? true } : {}),
      };
      mine.push(k); out.clips.push(k); for (const f of its) out.of.set(f, k);
    }
    if (mine.length) out.happenings.set(h.id, { clips: mine, person: !!h.what && !!h.theirs?.includes('what') });
  }
  kept.set(happenings, out); return out;
}
// Of a clip in several files those words count that were written down in any of them, the clip itself first.
function wordsKnown(files, words, sure) {
  const file = files.find((f) => words.get(f)?.state === 'talk'); if (file) { const { state, lines, unsure } = sure(file, words.get(file).partly); return { words: state, lines, unsure }; }
  const states = files.map((f) => words.get(f)?.state).filter(Boolean); return { words: WITHOUT[states.find((s) => s !== 'no_file') ?? states[0]] ?? 'not_listened' };
}

// ---------- counted ----------

function counted(clips) {
  const n = (test) => clips.filter(test).length; const sum = (of) => clips.reduce((x, k) => x + (k.lines ? of(k) : 0), 0); const photos = n((k) => k.motion === 'photo'); const by = (key, ...l) => n((k) => l.includes(k[key]));
  const watched = clips.filter((k) => k.watched_by_agent); const how = howSaid(watched.map((k) => ({ how: typeof k.watched_by_agent === 'string' ? k.watched_by_agent : null })));
  const more = { motion_partly: by('motion', 'partly'), motion_nothing_measured: by('motion', 'nothing_measured'), words_not_measured: by('words', 'not_measured'), not_listened: by('words', 'not_listened'), not_readable: by('words', 'not_readable'), voice_without_words: by('words', 'no_words') };
  return {
    clips: clips.length, ...(photos ? { photos } : {}), seen_in_stills: n((k) => k.stills), seen_in_motion: by('motion', 'seen'), watched: n((k) => k.motion === 'seen' || !!k.watched_by_agent), talk: by('words', 'clear', 'unsure', 'not_measured'), lines: sum((k) => k.lines), heard_clearly: sum((k) => k.lines - k.unsure), confirmed_by_person: n((k) => k.person), ...(watched.length ? { watched_by_agent: watched.length, ...(how ? { watched_how: how } : {}) } : {}),
    ...Object.fromEntries(Object.entries(more).filter(([, x]) => x)),
  };
}
export function knownOf(store, project, reader = OWNER_READER, among = null) {
  const a = all(store, project, reader); if (!among) return (a.counts ??= counted(a.clips)); return counted([...new Set([...among].map((f) => a.of.get(f)).filter(Boolean))]);
}
export function knownOfHappenings(store, project, reader = OWNER_READER) {
  const a = all(store, project, reader); return (a.told ??= new Map([...a.happenings].map(([id, h]) => [id, { ...counted(h.clips), person: h.person }])));
}
// Of a file that is sound alone only its words are known here. One that is held back, or is not in the film, has no marks.
export function knownOfClip(store, project, asset, reader = OWNER_READER) {
  const a = all(store, project, reader); const k = a.of.get(asset); if (k) return k; if (store.getAsset?.(asset)?.type !== 'audio' || !a.words.has(asset)) return null;
  return { asset, sound: true, ...wordsKnown([asset], a.words, a.sure) };
}

// Where words are heard in a clip, by its id, for who asks of a few clips and not of the film: { at: [[from_s, to_s]], unclear? }, unclear where
// a voice is heard of which no word was understood, or null where nobody listened to it. Not the words. Of a clip in several files those
// count that were written down in any of them.
export function spokenIn(store, project, reader = OWNER_READER) {
  const words = wordsByClip(store, project, { owner: !!reader.owner }); const { siblingsOf } = copyIndexOf(store, project); const of = new Map();
  const lines = store.db.prepare("SELECT in_s, out_s FROM observations WHERE project = ?1 AND asset = ?2 AND name = 'speech.text' AND in_s IS NOT NULL AND run = (SELECT run FROM observations WHERE project = ?1 AND asset = ?2 AND name = 'speech.text' ORDER BY CAST(substr(run, 2) AS INTEGER) DESC LIMIT 1)");
  const one = (id) => {
    if (store.getAsset(id)?.type === 'image') return { at: [] }; const files = [id, ...(siblingsOf.get(id) ?? []).filter((x) => x !== id)]; const has = (...states) => files.find((f) => states.includes(words.get(f)?.state));
    const talk = has('talk'); if (talk) return { at: lines.all(project, talk).map((r) => [r.in_s, r.out_s]) }; return has('nobody', 'no_sound') ? { at: [] } : has('unclear') ? { at: [], unclear: true } : null;
  };
  return (id) => { if (!of.has(id)) of.set(id, one(id)); return of.get(id); };
}

// ---------- in words ----------

const aside = (l) => { const x = l.filter(Boolean); return x.length ? ` (${x.join(', ')})` : ''; };
const count = (n, said) => (n ? `${num(n)} ${said}` : null);
function wordsPart(k, apart = true) {
  const left = !apart ? [] : [count(k.not_listened, 'not listened to yet'), count(k.not_readable, 'could not be listened to')];
  if (!k.talk) return left.some(Boolean) ? k.not_listened === k.clips - (k.photos ?? 0) ? 'words not listened to yet' : `nobody known to talk${aside(left)}` : k.voice_without_words ? `no words written down${aside([`${num(k.voice_without_words)} with a voice nobody could make out`])}` : 'nobody talks';
  const none = k.words_not_measured === k.talk;
  return `heard clearly ${none ? 'none' : num(k.heard_clearly)} of ${num(k.lines)} line${k.lines === 1 ? '' : 's'} in ${num(k.talk)} clip${k.talk === 1 ? '' : 's'}${aside([none ? 'not measured' : count(k.words_not_measured, 'not measured'), ...left])}`;
}
// Of what is said alone, for an answer that is of nothing else and says itself what was not listened to.
export function sureLine(k) { const line = k.talk ? wordsPart(k, false) : null; return line && `${line[0].toUpperCase()}${line.slice(1)}.`; }
// The one line an agent gets of a film or of some clips of it, or null where there are none.
export function knownLine(k) {
  if (!k?.clips) return null; const videos = k.clips - (k.photos ?? 0);
  return `Known of ${num(k.clips)} clip${k.clips === 1 ? '' : 's'}: ${[
    `seen in stills ${num(k.seen_in_stills)}`, videos ? `seen in motion ${num(k.seen_in_motion)}${k.photos ? ` of ${num(videos)} videos` : ''}${aside([count(k.motion_partly, 'more in part')])}` : null, k.watched_by_agent ? `watched by an agent ${num(k.watched_by_agent)}${aside([k.watched_how])}` : null,
    videos ? wordsPart(k) : null, `confirmed by a person ${num(k.confirmed_by_person)}`].filter(Boolean).join(', ')}.`;
}
const MOTION = { seen: 'seen in motion', partly: 'seen in motion only in part', nothing_measured: 'not seen in motion (nothing was measured to happen)', not_looked: 'not seen in motion' };
const SAID = {
  clear: () => 'words heard clearly', unsure: (k) => (k.unsure ? `words unsure in ${num(k.unsure)} of ${num(k.lines)} line${k.lines === 1 ? '' : 's'}` : 'words probably not all written down'), not_measured: () => 'words not measured', nobody: () => 'nobody talks', no_words: () => 'a voice, and no words written down',
  not_listened: () => 'not listened to yet', not_readable: () => 'words could not be read',
};
// The same of one clip. said: the marks alone, for a place that has a name over them.
export const clipSaid = (k) => clipLine(k)?.replace(/^Known of this \w+: |\.$/g, '') ?? null;
export function clipLine(k) {
  if (!k) return null; if (k.sound) return `Known of this sound: ${SAID[k.words](k)}.`;
  return `Known of this ${k.motion === 'photo' ? 'photo' : 'clip'}: ${[k.stills ? 'seen in stills' : 'not seen in stills', MOTION[k.motion], k.watched_by_agent ? `watched by an agent${aside([typeof k.watched_by_agent === 'string' ? k.watched_by_agent : null])}` : null, SAID[k.words]?.(k), k.person ? 'confirmed by a person' : 'not confirmed by a person'].filter(Boolean).join(', ')}.`;
}
// One clip in fields, with no name but its marks.
export const clipTold = (k) => (k ? Object.fromEntries(Object.entries(k).filter(([key]) => key !== 'asset')) : null);
// And of one happening, short: "stills 8 of 8, motion 0 of 8, heard clearly 1 of 3 lines, person no".
export function shortLine(k) {
  const videos = k.clips - (k.photos ?? 0); const left = k.not_listened ? `, ${num(k.not_listened)} not listened to` : '';
  const words = !videos ? null : k.talk ? `${k.words_not_measured === k.talk ? 'words not measured' : `heard clearly ${num(k.heard_clearly)} of ${num(k.lines)} line${k.lines === 1 ? '' : 's'}`}${left}` : k.not_listened ? 'words not listened to' : k.not_readable ? 'words not readable' : k.voice_without_words ? 'a voice, no words' : 'nobody talks';
  return [`stills ${num(k.seen_in_stills)} of ${num(k.clips)}`, videos ? `motion ${num(k.seen_in_motion)} of ${num(videos)}` : null, k.watched_by_agent ? `watched by an agent ${num(k.watched_by_agent)}` : null, words, `person ${k.person ? 'yes' : k.confirmed_by_person ? `${num(k.confirmed_by_person)} of ${num(k.clips)} clips` : 'no'}`].filter(Boolean).join(', ');
}
// The same in signs, for a film with so many happenings that a line of each is too long. TINY says once how to read it; a ? is what nobody
// measured or listened to, and a dash that there is nothing of it.
export const TINY = 'its clips seen in stills, seen in motion, lines heard clearly of those said, and whether a person confirmed it; ? is not known, - is none';
export function tinyLine(k) {
  const videos = k.clips - (k.photos ?? 0); const talk = k.talk ? (k.words_not_measured === k.talk ? '?' : `${k.heard_clearly}/${k.lines}`) : k.not_listened || k.not_readable ? '?' : '-';
  return `${k.seen_in_stills}/${k.clips} ${videos ? `${k.seen_in_motion}/${videos}` : '-'} ${videos ? talk : '-'} ${k.person ? 'yes' : 'no'}`;
}
