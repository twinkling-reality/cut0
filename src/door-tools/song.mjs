// A song as an agent asks for it before it cuts (cut0://song/<film>/<song>?at=41.2,80) and reads it: where somebody sings, where the
// full band comes in, where it can stop, and what comes after each second asked for. The map is song-cutter.mjs, what was heard song-ears.mjs.
import { atSecond, clearNear } from '../song-cutter.mjs';
import { Refusal } from '../refusal.mjs';

const FORM = 'the address is cut0://song/<project> for its songs, or cut0://song/<project>/<song>?at=<seconds>, with several seconds as at=12,40.5.';
export function songAsked(uri) {
  const [address, asked = ''] = uri.split(/\?(.*)/s); let [project, song] = [];
  try { [project, song = null] = address.slice('cut0://song/'.length).split('/').map(decodeURIComponent); } catch { throw new Refusal({ field: 'uri', fix: FORM }); }
  const at = (new URLSearchParams(asked).get('at') ?? '').split(',').map((x) => x.trim()).filter(Boolean).map(Number);
  if (at.some((x) => !Number.isFinite(x) || x < 0) || at.length > 40) throw new Refusal({ field: 'at', fix: 'at is up to 40 seconds of the song, as at=12,40.5.' });
  return { project, song, at };
}

const span = (x) => `${x.from_s}-${x.to_s}`; const mark = { sure: '', likely: ' likely', estimated: ' estimated', unsure: ' perhaps' }; const how = (x) => mark[x.sure] ?? ` ${x.sure}`;
const next = (x, none) => (x ? `in ${x.in_s} s, at ${x.at_s}${how(x)}` : none);
export function secondTold(map, t) {
  const a = atSecond(map, t); const { known } = map.singing; const none = known ? 'none after it' : 'not known'; const clear = a.line ? clearNear(map, t) : null;
  return {
    at_s: a.at_s, singing: a.line ? `inside a line${how(a.line)}, ${span(a.line)}: a cut here is heard${clear?.by_s ? `, the nearest second between words is ${clear.at_s}` : ''}` : a.singing,
    next_voice: next(a.next_voice, none), next_line_end: next(a.next_line_end, none), next_full_hit: next(a.next_full_hit, 'none after it'), can_stop: next(a.next_stop, 'nowhere after it'), ...(a.in_hole ? { in_a_hole: true } : {}),
  };
}
const kindOf = (s) => (s.page ? { listened_to: s.page.host, heard_from_s: s.page.from_s, heard_s: s.page.heard_s } : {});
export function songsTold(uri, list) {
  return { uri, songs: list.map((s) => ({ song: s.ref, ...(s.page ? { label: s.name } : {}), ...(s.map ? { seconds: s.map.duration_s } : kindOf(s)) })), line: `${list.length} song${list.length === 1 ? '' : 's'}. Read cut0://song/<project>/<song>?at=<seconds> before you cut one.` };
}
export function songTold(uri, s, at = []) {
  const head = { uri, song: s.ref, ...(s.page ? { label: s.name } : {}), ...kindOf(s) }; if (!s.cutter) return { ...head, ...(s.still_to_hear ? { still_to_hear: true } : {}), line: `Where somebody sings in it is not known: ${s.why}.` };
  const m = s.cutter; const { lines, pauses } = m.singing; const first = lines[0];
  const line = [m.singing.known || lines.length ? first ? `The first voice is at ${first.from_s} s${how(first)}` : 'Nobody was heard singing' : 'Whether somebody sings is not known', m.full_hits.length ? `the full band comes in at ${m.full_hits.slice(0, 6).map((h) => h.at_s).join(', ')} s` : 'no second stands out as the full band coming in', `${m.can_stop.length} place${m.can_stop.length === 1 ? '' : 's'} to stop at`].join('; ');
  return {
    ...head, seconds: m.seconds, line: `${line}.`, ...(s.held_back ? { held_back: s.held_back.map(([a, b]) => `${a}-${b}`), } : {}),
    ...(at.length ? { at: at.map((t) => secondTold(m, t)) } : {}),
    singing: { known_by: m.singing.how, lines: lines.map((l) => `${span(l)}${how(l)}`), pauses: pauses.map(span) },
    full_hits: m.full_hits.map((h) => `${h.at_s}${how(h)}${h.after_hole ? ', after a hole' : h.rise_db ? `, ${h.rise_db} dB up` : ''}`),
    holes: m.holes.map((h) => `${span(h)}${how(h)}${h.full_after ? ', then the full band' : ', then what was before'}`),
    can_stop: m.can_stop.map((x) => `${x.at_s}${how(x)}: ${x.why}${x.last_struck_s ? `, last struck at ${x.last_struck_s}` : ''}${x.let_ring ? ' (what is played goes on, so let it fade behind the cut)' : ''}`),
    good_to_a_s: m.within_s, not_known: 'What is sung, and what the song feels like. A backing voice or an instrument like a voice may stand among the lines, and right where the full band comes in a line can seem to begin up to half a second early.', more: 'What comes after a second you mean to cut at: ?at=<seconds>, several with commas.',
  };
}
