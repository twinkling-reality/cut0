// Whether what is said in a clip was read yet. No words can mean four things that ask for something else each: it was not
// read yet, it was read and nobody talks, a voice is there and no word of it was understood, or it could not be read. Every
// read that gives spoken words says which (speech-search.mjs, the clip itself, find and its answer line, kit footage, the
// Footage page), so that "0 lines" is never taken for "nobody talks".
//
//   { state: 'talk' | 'nobody' | 'unclear' | 'no_sound' | 'not_read' | 'failed' | 'no_file', line, why?, partly? }
//
// partly: a clip that was read, and probably not all of it, with why. A loud group outdoors gives one line twice and little else, and
// what is missing may be the joke. It is told from what is kept of the reading, and nothing is read again for it.
//
// Nothing of what is said is in it, only whether there are words, which is told where they are not shared too
// (speech-meta.mjs). A clip that is held back is in no count and has no answer here, and of one that is held in part only
// what is outside of that counts. owner: whether the person asks: an agent hears why a step failed where cut0 knows the
// cause, and not what a program answered.
import { NO_SPEECH_MODEL } from './ingest/common.mjs';
import { jobReason, whyOf } from './ingest/why.mjs';
import { heardRange, overlaps } from './holds.mjs';
import { mergeSpans, subtractSpanList } from './footage/common.mjs';
import { forgettable } from './newest.mjs';
import { isNear } from './word-times.mjs';

const num = (n) => n.toLocaleString('en-US');
const clips = (n) => `${num(n)} clip${n === 1 ? '' : 's'}`;
export const NOT_NOBODY = 'which does not say that nobody talks';

const IN_ALL = 'all heard speech is inside held ranges';
function failedWhy(job, owner) {
  if (!owner && whyOf(job) === 'other') return 'the step that reads it failed, and the person sees why on the clip in cut0';
  const line = jobReason(job, { look: ({ why }) => ({ why, ready: false }) })?.line ?? 'the reason was not kept';
  return line.replace(/\.$/, '').replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase());
}
// Why a step that was left out was, where that says that the words cannot be read here.
function skippedWhy(speech, sound) {
  const note = speech?.status === 'skipped' ? speech.note ?? '' : '';
  if (note.startsWith('SpeechTranscriber is not available')) return 'this Mac cannot write down speech';
  if (note.startsWith(NO_SPEECH_MODEL)) return 'no model of speech for it is on this Mac';
  return sound?.status === 'skipped' && sound.note === 'sound cannot be decoded' ? 'its sound cannot be decoded' : null;
}

// What speaks against a reading, in words, or null. voice: [[from_s, to_s]] where the voice alone sounds, its words heard or not
// (word-hearing.mjs), of which the murmur of a crowd is no part; a laugh is a voice too. lines: [{ in_s, out_s, text, words, clear }] in their order. A voice with no word near it for so long and so much of
// all there is, a line written down again right after itself, or words that the two programs that hear them mostly do not agree on.
const NEAR_S = 0.4; const MISSED_S = 2; const MISSED = 1 / 3; const SAME_WORDS = 3; const AGAIN_S = 15; const AGREE = 0.5; const ENOUGH_WORDS = 4;
export function partlyRead(voice, lines) {
  const why = []; const long = (list) => list.reduce((n, [a, b]) => n + b - a, 0); const wordsOf = (l) => String(l.text ?? '').toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
  const sounds = mergeSpans(voice.filter(isNear).map(([a, b]) => [a, b])); const near = lines.flatMap((l) => (l.words?.length && l.words.every(Array.isArray) ? l.words : [[l.in_s, l.out_s]]).map(([a, b]) => [a - NEAR_S, b + NEAR_S]));
  const missed = long(subtractSpanList(sounds, near)); if (missed >= MISSED_S && missed >= MISSED * long(sounds)) why.push(`a voice is heard for ${Math.round(missed)} s in which no word was written down`);
  if (lines.some((l, i) => i && wordsOf(l).length >= SAME_WORDS && l.in_s - lines[i - 1].out_s < AGAIN_S && wordsOf(l).join(' ') === wordsOf(lines[i - 1]).join(' '))) why.push('one line is written down twice in a row');
  const told = lines.filter((l) => Number.isFinite(l.clear?.alike)); const n = told.reduce((k, l) => k + wordsOf(l).length, 0);
  if (n >= ENOUGH_WORDS && told.reduce((k, l) => k + l.clear.alike * wordsOf(l).length, 0) / n < AGREE) why.push('of most words it is not sure');
  return why.length ? why.join(', and ') : null;
}
// Of one clip, by the newest time it was read; kept as long as that is the newest.
const doubted = forgettable();
function partlyOf(store, project, asset, event) {
  let all = doubted.get(store); if (!all) doubted.set(store, all = new Map()); const key = `${project} ${asset}`; const was = all.get(key); if (was?.event === event) return was.why;
  const rows = store.db.prepare(`SELECT name, in_s, out_s, value FROM observations WHERE project = ?1 AND asset = ?2 AND name IN ('speech.text', 'speech.voice')
    AND run = (SELECT run FROM observations WHERE project = ?1 AND asset = ?2 AND name = 'speech.text' ORDER BY event DESC LIMIT 1) ORDER BY in_s`).all(project, asset).map((r) => ({ ...r, ...JSON.parse(r.value) }));
  const why = partlyRead(rows.find((r) => r.name === 'speech.voice')?.stretches ?? [], rows.filter((r) => r.name === 'speech.text')); all.set(key, { event, why }); return why;
}

// What is kept of each clip that somebody talks in, a few clips at a time, before all of them are asked for at once.
export function* doubtedSteps(store, project) {
  let n = 0; const rows = store.db.prepare("SELECT asset, max(event) AS event FROM observations WHERE project = ? AND name = 'speech.text' AND asset IS NOT NULL GROUP BY asset").all(project); yield;
  for (const r of rows) if (!store.heldOf(r.asset)) { partlyOf(store, project, r.asset, r.event); if (++n % 50 === 0) yield; }
}

// Every clip of a film that has a length, each with its state: Map(asset, { state, why? }). Kept until the log goes on or a step that
// listens changes its state, since every search of the footage asks for it.
const kept = forgettable();
export function wordsByClip(store, project, { owner = false } = {}) {
  const jobs = store.db.prepare("SELECT count(*) AS n, max(id) AS last, sum(status = 'queued') AS queued, sum(status = 'running') AS running, sum(status = 'failed') AS failed FROM jobs WHERE project = ? AND kind IN ('sound', 'speech')").get(project);
  const mark = [store.head?.()?.hash, ...Object.values(jobs)].join(' '); const key = `${project} ${owner}`;
  let films = kept.get(store); if (!films) kept.set(store, films = new Map());
  if (films.get(key)?.mark !== mark || !store.head) films.set(key, { mark, states: statesOf(store, project, owner) });
  return films.get(key).states;
}
function statesOf(store, project, owner) {
  const { db } = store; const last = new Map();
  for (const j of db.prepare("SELECT ref, kind, status, error, note, data FROM jobs WHERE project = ? AND kind IN ('sound', 'speech') ORDER BY id").all(project)) last.set(`${j.kind} ${j.ref}`, j);
  const of = (sql) => new Set(db.prepare(sql).all(project).map((r) => r.asset));
  const lines = new Map(db.prepare("SELECT asset, max(event) AS event FROM observations WHERE project = ? AND name = 'speech.text' AND asset IS NOT NULL GROUP BY asset").all(project).map((r) => [r.asset, r.event]));
  const written = of("SELECT DISTINCT asset FROM runs WHERE project = ? AND extractor = 'cut0.speech' AND asset IS NOT NULL");
  const quiet = new Map(db.prepare("SELECT asset, json_array_length(value, '$.spans') AS n FROM observations WHERE project = ? AND name = 'sound.speech' AND asset IS NOT NULL ORDER BY event").all(project).map((r) => [r.asset, r.n === 0]));
  const files = of("SELECT DISTINCT asset FROM asset_paths WHERE project = ? AND path LIKE '/%'");
  const outside = (id, hold) => db.prepare("SELECT in_s, out_s FROM observations WHERE project = ? AND asset = ? AND name = 'speech.text'").all(project, id).some((o) => o.in_s === null || !overlaps(...heardRange('speech.text', o.in_s, o.out_s), hold));
  const out = new Map();
  for (const a of store.listAssets(project)) {
    if (a.type !== 'video' && a.type !== 'audio') continue;
    const hold = store.heldOf(a.id); if (hold === true) continue;
    const [sound, speech] = ['sound', 'speech'].map((kind) => last.get(`${kind} ${a.id}`)); const has = (...states) => [sound, speech].find((j) => states.includes(j?.status));
    const talk = lines.has(a.id) && (!Array.isArray(hold) || outside(a.id, hold)); const cannot = a.sound_status === 'no decoder' ? 'its sound cannot be decoded' : skippedWhy(speech, sound); const failed = has('failed');
    const partly = talk && !hold ? partlyOf(store, project, a.id, lines.get(a.id)) : null;
    out.set(a.id, talk ? { state: 'talk', ...(partly ? { partly } : {}) }
      : quiet.get(a.id) || lines.has(a.id) || (speech?.status === 'skipped' && speech.note?.startsWith(IN_ALL)) ? { state: 'nobody' }
        : written.has(a.id) ? { state: 'unclear' }
          : a.type === 'video' && !a.sound && !a.audio && (a.plan?.hasAudio === false || sound?.note === 'no sound stream') && !cannot ? { state: 'no_sound' }
            : failed ? { state: 'failed', why: failedWhy({ ...failed, data: JSON.parse(failed.data ?? '{}') }, owner) } // what comes after it finds nothing to go on
              : has('running') ? { state: 'not_read', why: 'cut0 listens to it now', waits: true } : has('queued') ? { state: 'not_read', why: 'it waits for its turn', waits: true }
                : cannot ? { state: 'failed', why: cannot }
                  : files.has(a.id) ? { state: 'not_read', why: 'cut0 was not asked to listen to it' } : { state: 'no_file' });
  }
  return out;
}

const LINES = {
  talk: () => 'Somebody talks in it, and what is said is written down.',
  nobody: () => 'Listened to all of it: nobody talks.',
  unclear: () => 'Listened to all of it: a voice is heard, and no word of it was understood.',
  no_sound: () => 'It has no sound.',
  no_file: () => `It is known from a library only and cannot be listened to, ${NOT_NOBODY}.`,
  failed: (why) => `What is said in it could not be read, ${NOT_NOBODY}: ${why}.`,
};
// Of a clip that is held back in part, no more than that nothing is there outside of it.
const IN_PART = 'No words were found in what of it is not held back.';

// How far a film is: { clips, read, talk, nobody, ..., failed_because?, line }, without what is none. among: only these clips. waits: how
// many of those that are not read come by themselves. A clip with no file is in no count but its own.
export function wordsOfFilm(store, project, { among = null, owner = false } = {}) {
  const n = { talk: 0, nobody: 0, unclear: 0, no_sound: 0, not_read: 0, failed: 0, no_file: 0 }; const why = new Map(); let waits = 0; let partly = 0;
  for (const [id, x] of wordsByClip(store, project, { owner })) {
    if (among && !among.has(id)) continue;
    n[x.state] += 1; if (x.waits) waits += 1; if (x.partly) partly += 1;
    if (x.state === 'failed') why.set(x.why, (why.get(x.why) ?? 0) + 1);
  }
  const read = n.talk + n.nobody + n.unclear + n.no_sound; const all = read + n.not_read + n.failed;
  const out = { clips: all, read, ...Object.fromEntries(Object.entries(n).filter(([, x]) => x)), ...(waits ? { waits } : {}), ...(partly ? { partly } : {}), ...(why.size ? { failed_because: Object.fromEntries(why) } : {}) };
  return { ...out, line: all ? [`What is said was read in ${read === all ? (all === 1 ? 'the one clip' : `all ${clips(all)}`) : `${num(read)} of ${clips(all)}`}${read ? `: words in ${num(n.talk)}, nobody talks in ${num(n.nobody + n.no_sound)}${n.unclear ? `, a voice and no word understood in ${num(n.unclear)}` : ''}` : ''}.`, ...leftLines(project, out)].join(' ') : 'No clip here can have words.' };
}
function leftLines(project, { partly = 0, not_read: left = 0, waits = 0, failed = 0, failed_because: why = {} }) {
  const causes = Object.entries(why).sort((a, b) => b[1] - a[1]);
  return [
    left ? `${num(left)} ${left === 1 ? 'is' : 'are'} not read yet, ${NOT_NOBODY} in ${left === 1 ? 'it' : 'them'}${waits ? ': cut0 goes on by itself, so ask again later' : ''}.` : null,
    failed ? `${num(failed)} could not be read: ${causes.slice(0, 3).map(([w, k]) => (causes.length > 1 ? `${w} (${num(k)})` : w)).join('; ')}.` : null,
    partly ? `Of ${clips(partly)} with words probably not all was read: cut0://speech/${project}?partly=1 lists ${partly === 1 ? 'it' : 'them'}.` : null,
  ].filter(Boolean);
}

// What a search of the words says where some of them were not there to be searched, or null where all were.
export function wordsLeft(store, project, opts = {}) {
  const w = wordsOfFilm(store, project, opts);
  return w.not_read || w.failed || w.partly ? [`What is said was searched in ${w.read === w.clips ? `all ${clips(w.clips)}` : `${num(w.read)} of ${clips(w.clips)}`}.`, ...leftLines(project, w)].join(' ') : null;
}

// The clips of which probably not all was read, and those in which a voice is heard and no word was understood: what is worth hearing
// with one's own ears, [{ asset, state, why }].
export function partlyIn(store, project, opts = {}) {
  return [...wordsByClip(store, project, opts)].flatMap(([asset, x]) => (x.partly || x.state === 'unclear' ? [{ asset, state: x.state, why: x.partly ?? 'a voice is heard, and no word of it was understood' }] : []));
}

// One clip: { state, line, why?, partly? }, or null for a picture and for one that is held back.
export function wordsOfClip(store, project, asset, { owner = false } = {}) {
  const x = wordsByClip(store, project, { owner }).get(asset);
  if (!x) return null;
  const { state, why, partly } = x;
  if (partly) return { state, partly, line: `Somebody talks in it, and probably not all that is said is written down: ${partly}.` };
  if (state === 'not_read') { const film = wordsOfFilm(store, project); return { state, why, line: `What is said in it is not read yet, ${NOT_NOBODY}: ${why}. cut0 has read ${num(film.read)} of ${clips(film.clips)} of this film.` }; }
  return { state, ...(why ? { why } : {}), line: Array.isArray(store.heldOf(asset)) && ['nobody', 'unclear'].includes(state) ? IN_PART : LINES[state](why) };
}
