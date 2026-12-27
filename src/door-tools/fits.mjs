// What fits a place in a cut, as an agent asks for it (cut0://fits/<project>?after=12) and reads it: the best pieces first,
// each with its seconds and why in words, and one line on what the order rests on. The answer itself is fits.mjs.
import { KINDS } from '../fits.mjs';
import { Refusal } from '../refusal.mjs';

const NUMBERS = ['after', 'before', 'instead_of', 'most', 'long_s'];
const MOST_NEED = 300;

export function fitsAsked(uri) {
  const [address, asked = ''] = uri.split(/\?(.*)/s);
  const query = new URLSearchParams(asked);
  let [project, cut] = [];
  try { [project, cut = null] = address.slice('cut0://fits/'.length).split('/').map(decodeURIComponent); } catch { throw new Refusal({ field: 'uri', fix: 'the address is cut0://fits/<project>?after=<shot>, or cut0://fits/<project>/<cut>?after=<shot>.' }); }
  const q = {};
  for (const k of NUMBERS) {
    const raw = query.get(k);
    if (raw === null) continue;
    const n = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(n) || (k !== 'long_s' && !Number.isInteger(n))) throw new Refusal({ field: k, fix: `${k} is ${k === 'long_s' ? 'a number of seconds' : k === 'most' ? 'how many pieces, a whole number' : 'the number of a shot in the cut'}.` });
    q[k] = n;
  }
  const need = query.get('need')?.trim() || null;
  if (need && need.length > MOST_NEED) throw new Refusal({ field: 'need', fix: `need is what is wanted there in a few words, up to ${MOST_NEED} characters.` });
  const { most = 5, long_s = null, ...place } = q;
  return { project, cut, place, most, long_s, need, without: (query.get('without') ?? '').split(',').map((x) => x.trim()).filter(Boolean), reason: true };
}

const WORDS = new Map(KINDS.map((k) => [k.id, k.words]));
export function fitsTold(uri, a) {
  const first = Object.keys(a.weights.of).slice(0, 4).map((k) => WORDS.get(k));
  return {
    uri, line: a.line, fits_well: a.fits_well, cut: a.cut, place: a.place,
    pieces: a.pieces.map(({ clip, what, from_s, to_s, why, but, only_here: only, or, takes }) => ({ clip, what, from_s, to_s, why: why.join('; '), ...(only?.length ? { only_here: only.join('; ') } : {}), ...(or?.length ? { or: or.map((x) => `${x.from_s}-${x.to_s}${x.only_here.length ? `: ${x.only_here.join('; ')}` : ''}`) } : {}), ...(but?.length ? { but: but.join('; ') } : {}), ...(takes.length ? { other_takes: takes.map((t) => `${t.clip} ${t.from_s}-${t.to_s}`) } : {}) })),
    rests_on: a.weights.from === 'even' ? 'Every kind of fit counts the same: there is no cut of this person yet with enough shots to tell what counts for them.'
      : `What counts most was worked out from ${a.weights.from === 'this film' ? `${a.weights.shots} shots of this film` : `the shots of ${a.weights.from}`}: ${first.join('; ')}.`,
    ...(a.weights.seconds ? { seconds_rest_on: a.weights.seconds } : {}),
    more: 'Look at a piece before you use it (frames, or cut0://asset/<clip>). `or` has other seconds of the same clip that may be the wanted ones as well: look at each, take one. need=<what is wanted there, in words>, without=<kinds of fit>, long_s= and most= change the question.',
  };
}
