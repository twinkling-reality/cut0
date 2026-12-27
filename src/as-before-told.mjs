// What of a cut that was sent is as it was in the one before it, kept beside its lists when it was made (kit/as-before.mjs measures it on the
// two movies), and told to an agent that asks what is wrong with the cut (problems-cut.mjs). No file and no word that somebody says is
// in it: a shot is its row in its part, and of a clip that reader is not shown only the number is told.
import fs from 'node:fs';
import path from 'node:path';
import { formatClock } from './clock.mjs';
import { listSentFilms } from './work-folders/project-format.mjs';

export const AS_BEFORE_FILE = 'AS-BEFORE.json';
const MOST = 12; const s1 = (x) => Math.round(x * 10) / 10; const s2 = (x) => Math.round(x * 100) / 100; const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`; const listed = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const clock = (s) => formatClock(s, { hours: true, floor: true });

// held: as asBefore gives it; parts: the names of the parts in their order; clipOf(clip, media): the asset of a row's file, or null.
export function keepAsBefore(dir, held, { parts, clipOf }) {
  const shot = (s) => ({ part: parts.indexOf(s.part), row: s.row, at_s: s2(s.at_s), ...(s.to_s === undefined ? {} : { to_s: s2(s.to_s) }), asset: clipOf(s.file, s.media), src: s.src?.map(s2) ?? null, ...(s.what ? { what: s.what } : {}) });
  fs.writeFileSync(path.join(dir, AS_BEFORE_FILE), `${JSON.stringify({
    against: held.against, measured: held.measured, shots: held.shots, same: held.same, later: held.later, sound_same: held.sound_same, song_gone_on: held.song_gone_on ?? 0, new: held.new.map(shot), changed: held.changed.map(shot), gone: held.gone.map(shot),
    sound: held.sound.map((x) => ({ from_s: s2(x.from_s), to_s: s2(x.to_s), shots: x.shots, what: x.what })), wrong: held.wrong.map((w) => ({ of: w.of, at_s: s2(w.at_s), ...(w.to_s === undefined ? {} : { to_s: s2(w.to_s) }), what: w.what })), seconds: held.of_new?.seconds ?? null, at_most_s: held.of_new?.at_most_s ?? null,
  }, null, 1)}\n`);
}

const OTHER = { clip: 'another clip', piece: 'a ready-made piece, or none any more', length: 'another length', speed: 'another speed', seconds: 'other seconds of its clip', framing: 'framed another way', fade: 'another fade' };
const WRONG = { picture: 'the picture is not the one that was there', gone: 'nothing is heard where something was', new: 'something is heard where nothing was', level: 'it is louder or softer', late: 'the sound comes at another moment', other: 'something else is heard' };
// The same for whoever reads: { told, spans, problems, new, line }, or null where nothing was kept. parts: those of the cut, by the names this reader has for them;
// shown: whether a stretch of a clip may be shown to them.
export function asBeforeRead(root, name, { parts, shown }) {
  let kept; try { const film = listSentFilms(root).films.find((f) => f.name === name); kept = film && JSON.parse(fs.readFileSync(path.join(film.full_dir, AS_BEFORE_FILE), 'utf8')); } catch { return null; }
  if (!kept || typeof kept.against !== 'string' || !Array.isArray(kept.new)) return null;
  const partAt = (s) => parts.find((p) => s >= p.from_s - 1e-6 && s < p.to_s - 1e-6)?.name ?? null; const open = (s) => !!s.asset && shown({ asset: s.asset, in_s: s.src?.[0] ?? 0, out_s: s.src?.[1] ?? Infinity }); const called = (s) => `${s.row} of ${partAt(s.at_s)} at ${clock(s.at_s)}`;
  const say = (list, one) => { const seen = list.filter(open); const more = list.length - Math.min(seen.length, MOST); return [...seen.slice(0, MOST).map(one), ...(more ? [`${more} more`] : [])]; };
  const nothing = !kept.new.length && !kept.changed.length && !kept.gone.length; const later = (kept.later ?? []).map((x) => `${x.shots} of them ${s1(Math.abs(x.by_s))} s ${x.by_s > 0 ? 'later' : 'earlier'}`);
  const line = [
    `Held against ${kept.against}${kept.measured ? ' on the two finished movies' : ' by the lists alone, as one of the movies is gone'}: ${!kept.same ? 'no shot is as it was.' : `${nothing ? 'all' : 'the other'} ${plural(kept.same, 'shot')} ${kept.same === 1 ? 'is as it was' : 'are as they were'}, picture for picture${later.length && later.length < 4 ? `, ${listed(later)}` : later.length ? ', many of them at another time' : ''}; ${kept.sound_same === kept.same ? 'the same sound under them' : kept.song_gone_on ? `${kept.sound_same ? `the same sound under ${kept.sound_same} of them, and under ${kept.song_gone_on}` : `under ${kept.song_gone_on === kept.same ? 'them' : `${kept.song_gone_on} of them`}`} the song has gone on with the film and all else is the same` : `the same sound under ${kept.sound_same} of them`}.`}`,
    kept.new.length ? `New: ${listed(say(kept.new, called))}.` : null, kept.changed.length ? `Another: ${listed(say(kept.changed, (s) => `${called(s)} (${(s.what ?? []).map((k) => OTHER[k]).filter(Boolean).join(', ')})`))}.` : null, kept.gone.length ? `Gone: ${plural(kept.gone.length, 'shot')}.` : null,
  ].filter(Boolean).join(' ');
  return {
    against: kept.against, measured: !!kept.measured, line, spans: [...kept.new, ...kept.changed].map((s) => [s.at_s, s.to_s ?? s.at_s]), told: { against: kept.against, measured: !!kept.measured, same: kept.same, sound_same: kept.sound_same, song_gone_on: kept.song_gone_on ?? 0, new: kept.new.filter(open).map((s) => ({ part: partAt(s.at_s), row: s.row, at_s: s.at_s, to_s: s.to_s })), changed: kept.changed.filter(open).map((s) => ({ part: partAt(s.at_s), row: s.row, at_s: s.at_s, to_s: s.to_s, what: s.what ?? [] })), gone: kept.gone.length },
    problems: [
      ...(kept.wrong ?? []).map((w) => ({ at_s: w.at_s, part: partAt(w.at_s), says: `${w.to_s === undefined ? 'Here' : `From here to ${clock(w.to_s)}`} the movie is not as in ${kept.against}, though its lists say it is: ${WRONG[w.what] ?? WRONG.other}.` })),
      ...(kept.at_most_s && kept.seconds > kept.at_most_s + 0.02 ? [{ says: `The film is ${clock(kept.seconds)}, ${s1(kept.seconds - kept.at_most_s)} s more than the ${clock(kept.at_most_s)} it may be.` }] : []),
    ],
  };
}
