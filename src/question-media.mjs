// What a question plays, so that the owner hears and sees it where it is asked (docs/reference/story.md,
// "What a question plays").
//
//   an answer   media (ranges in order), song, or both: a decision's options and a held version's
//               held_options give them alike. A song with no media plays under the pictures the question
//               is about, the same pictures for every answer: the answer's own version, else what the
//               question names (about), else the version it is asked of, else what the part plays now.
//   about       the shot, or the few, the question itself asks about: about on a decision, held_about on
//               a held version.
//
// The words that send an agent to these fields are in question-fields.mjs. Nothing is made here: a
// preview is made when the owner asks for it (previews.mjs).
import { Q, seconds } from './time.mjs';
import { round6, rangeUri } from './records.mjs';
import { rangeOf, lengthOf as fileLength, MAX_RANGE_S } from './preview-plan.mjs';
import { HELD } from './graph/schema.mjs';

// How long before the song comes in a long version starts playing, in seconds.
const LEAD_S = 3;
// A song with no pictures at all plays this long.
const ALONE_S = 30;

const at0 = (x) => { try { return x === undefined || x === null ? null : seconds(x); } catch { return null; } };
const ZERO = new Q(0n);
const less = (a, b) => a.cmp(b) < 0;

// The preview side of pictures with a song under them:
//   pictures   { record, length, filmIn }: the side that shows them, whole; how long they are; where they
//              start in the film (or null), for a song placed by film time
//   song       { asset, song_in, film_in, at, out }, as a record keeps it
// Pictures longer than a preview start LEAD_S before the song comes in.
function songSide({ record, length, filmIn }, song) {
  // A start past the end of pictures that were cut shorter since is no start: the song plays from the first.
  const named = song.at !== undefined && less(at0(song.at) ?? ZERO, length) ? at0(song.at) : null;
  const film = at0(song.film_in);
  const inFilm = named === null && film !== null && filmIn && less(ZERO, film) ? film.sub(filmIn) : null;
  const at = named ?? (inFilm && !less(inFilm, ZERO) && less(inFilm, length) ? inFilm : ZERO);
  // A side that is a range of an edit or a file counts from that file's start, any other from its own.
  const from = at0(record.in) ?? ZERO;
  const under = { ...record, song: { asset: song.asset, in: String(song.song_in ?? 0), ...(song.out ? { out: String(song.out) } : {}), at: from.add(at).toString() } };
  if (!less(seconds(MAX_RANGE_S), length)) return { side: under, length, at };
  const lead = seconds(LEAD_S);
  const start = less(lead, at) ? at.sub(lead) : ZERO;
  const left = length.sub(start);
  const most = seconds(MAX_RANGE_S - 1); // a whole frame inside the limit at any frame rate
  const end = start.add(less(most, left) ? most : left);
  return { side: { ...under, in: from.add(start).toString(), out: from.add(end).toString() }, length: end.sub(start), at };
}

// How long pictures a question names play, or null when one of them does not say: from their own in and out.
export function lengthNamed(list, assetOf) {
  let sum = ZERO;
  for (const x of list ?? []) {
    const r = rangeOf(x);
    const a = r && assetOf(r.asset);
    const end = a && a.type !== 'audio' ? r.out ?? fileLength(a) : null;
    if (!end) return null;
    sum = sum.add(end.sub(r.in ?? ZERO));
  }
  return list?.length ? sum : null;
}

// What questions play, for one reader of one story (story.mjs):
//   lengthOf(list)      how long a list of ranges plays, as a Q
//   sideOf(list, rec)   the side that shows a list kept on a record, whole
//   previewOf(of)       the preview of a side, as the story gives one
//   assetOf(id), shown(range), heldIn(list), owner
//   silent(id)          why a song is not heard in a preview (previews.mjs), or null
export function createQuestionPlays({ owner, assetOf, lengthOf, sideOf, previewOf, shown, heldIn, silent = () => null }) {
  // Ranges each with an in and an out: a file named without them plays whole.
  const whole = (list) => list.map((x) => rangeOf(x)).filter((r) => r && assetOf(r.asset)).map((r) => {
    const end = r.out ?? fileLength(assetOf(r.asset));
    return end ? rangeUri(r.asset, r.in ?? ZERO, end) : null;
  }).filter(Boolean);
  const pictures = (list, record = null, filmIn = null) => {
    const ranges = record ? list : whole(list ?? []);
    if (!ranges.length) return null;
    return { list: ranges, record: sideOf(ranges, record ?? { ranges }), length: lengthOf(ranges), filmIn };
  };
  const out = (side, length, extra = {}) => ({ side, duration_s: round6(length.toNumber()), preview: previewOf(side), ...extra });
  // Media that is sound alone is a song: { asset, song_in, out }.
  const songOf = (media) => {
    const r = media?.length === 1 ? rangeOf(media[0]) : null;
    return r && assetOf(r.asset)?.type === 'audio' ? { asset: r.asset, song_in: (r.in ?? ZERO).toString(), ...(r.out ? { out: r.out.toString() } : {}) } : null;
  };
  const self = {
    pictures,
    // Ranges a question names: { side, duration_s, preview }, or held.
    ranges(media) {
      const p = pictures(media);
      if (!p) return null;
      if (!owner && heldIn(p.list)) return { side: HELD, preview: null };
      return less(seconds(MAX_RANGE_S), p.length) ? out({ ...p.record, in: (at0(p.record.in) ?? ZERO).toString(), out: (at0(p.record.in) ?? ZERO).add(seconds(MAX_RANGE_S - 1)).toString() }, seconds(MAX_RANGE_S - 1)) : out(p.record, p.length);
    },
    // An answer with a song: what it plays in place of its pictures alone. own: the pictures it names
    // itself; under(): those the question is about. Null when it has no song.
    song(o, { own = null, under = () => null }) {
      const song = o.song ?? songOf(o.media);
      if (!song) return null;
      const held = !owner && !shown({ asset: song.asset, in_s: null, out_s: null });
      if (held) return o.song ? { song: HELD } : { song: HELD, side: HELD, preview: null };
      const why = silent(song.asset);
      const words = { song: { asset: song.asset, song_in_s: round6((at0(song.song_in) ?? ZERO).toNumber()), ...(why ? { silent: why } : {}) } };
      const p = (own?.list.length && !songOf(own.list) ? own : null) ?? under();
      if (p && !owner && heldIn(p.list)) return { ...words, side: HELD, preview: null };
      if (p) { const s = songSide(p, song); return out(s.side, s.length, { song: { ...words.song, at_s: round6(s.at.toNumber()) } }); }
      // No pictures at all: the song by itself.
      const from = at0(song.song_in) ?? ZERO;
      const last = at0(song.out) ?? fileLength(assetOf(song.asset));
      const most = from.add(seconds(ALONE_S));
      const end = last && less(last, most) ? last : most;
      return less(from, end) ? out({ asset: song.asset, in: from.toString(), out: end.toString() }, end.sub(from), words) : { ...words, side: null, preview: null };
    },
  };
  return self;
}
