// Whether what is said in a clip is heard in a version: a version that came with a movie of its own may play a
// shot's picture with its sound turned down, or off under a song, and then no cut in it goes through a word that
// anyone hears. The movie's sound at that place is compared with the clip's. A version without such a movie is
// played from its clips, with their sound, so there is nothing to compare.
//
// shots(project, version), clipFile(asset) and movieFile(id) are handed in by the daemon, as the pictures of a
// sound get them (sound-picture.mjs): the same shots and the same movie he hears.
import { soundOf, RATE } from './sound-picture.mjs';

// This much of the clip up to the cut (or from it on, where a shot begins there) is looked for in the movie, and
// the movie may run this much before or after the place its shots say.
const PART_S = 1.2;
const SLACK_S = 0.12;
const LEAST_S = 0.2;
// How alike the two have to be. Speech 14 dB under a song is still above it; two sounds that have nothing to do
// with each other stay well below.
const ALIKE = 0.2;
const SAME_PLACE_S = 0.05;
const near = (a, b) => Math.abs(a - b) <= SAME_PLACE_S;

// Half the samples, and the low end taken out: what wind and bass have most of.
function thin(pcm) {
  const out = new Float32Array(pcm.length >> 1);
  let was = 0;
  for (let i = 0; i < out.length; i++) { const x = (pcm[2 * i] + pcm[2 * i + 1]) / 2; out[i] = x - was; was = x; }
  if (out.length) out[0] = 0;
  return out;
}
// How much of the clip's sound is in the movie's, 0 to 1, wherever in it that begins.
export function alike(clip, movie) {
  const [c, m] = [thin(clip), thin(movie)];
  let ours = 0;
  for (const x of c) ours += x * x;
  if (!ours || m.length < c.length) return 0;
  let theirs = 0;
  for (let i = 0; i < c.length; i++) theirs += m[i] * m[i];
  let best = 0;
  for (let lag = 0; lag + c.length <= m.length; lag++) {
    if (lag) theirs += m[lag + c.length - 1] ** 2 - m[lag - 1] ** 2;
    if (theirs <= 1e-9) continue;
    let both = 0;
    for (let i = 0; i < c.length; i++) both += c[i] * m[lag + i];
    best = Math.max(best, Math.abs(both) / Math.sqrt(ours * theirs));
  }
  return best;
}

// A place is { clip, source_in_s, source_out_s, film_in_s, at_s, source_at_s, edge }, its seconds as the
// version's shots are laid end to end.
export function createClipHeard({ shots, clipFile, movieFile }) {
  // The shot of a place as the page has it: null where the page has no such shot.
  function shown(project, version, place) {
    let read;
    try { read = shots(project, version); } catch { return null; }
    const s = (read?.shots ?? []).filter((x) => x.clip === place.clip && typeof x.film_in_s === 'number' && near(x.source_in_s, place.source_in_s) && near(x.source_out_s, place.source_out_s))
      .sort((a, b) => Math.abs(a.film_in_s - place.film_in_s) - Math.abs(b.film_in_s - place.film_in_s))[0];
    return s ? { read, s } : null;
  }
  return {
    // The second of a place on the clock of the page, where the version's own file sets its shots further apart.
    secondOf(project, version, place) {
      const got = shown(project, version, place);
      return got ? got.s.film_in_s + place.at_s - place.film_in_s : place.at_s;
    },
    // What has to be listened to, { key, run }: run gives true, false, or null where it cannot be told. Null
    // where the version has no movie of its own.
    ask(project, version, place) {
      const got = shown(project, version, place);
      const movie = got?.read.preview;
      if (movie?.status !== 'ready' || typeof got.s.movie_in_s !== 'number') return null;
      const t = place.source_at_s;
      const [from, to] = place.edge === 'in' ? [t, Math.min(place.source_out_s, t + PART_S)] : [Math.max(place.source_in_s, t - PART_S), t];
      const at = got.s.movie_in_s + from - place.source_in_s;
      return {
        key: `${movie.id} ${place.clip} ${from.toFixed(3)} ${to.toFixed(3)} ${at.toFixed(3)}`,
        async run() {
          const [a, b] = [clipFile(place.clip), movieFile(movie.id)];
          if (!a || !b || to - from < LEAST_S) return null;
          try {
            const start = Math.max(0, at - SLACK_S);
            const [clip, film] = [await soundOf(a, from, to), await soundOf(b, start, at + to - from + SLACK_S)];
            if (clip.pcm.length < LEAST_S * RATE) return null;
            return alike(clip.pcm, film.pcm) >= ALIKE;
          } catch { return null; }
        },
      };
    },
  };
}
