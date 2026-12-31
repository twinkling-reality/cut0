// Whether two moments have one certain thing in common or only two of a kind, and whether a place is a spot with a name. For the links between
// clips (story-links.mjs): a lantern somebody lost and one that is found may be the same, a fence here and a fence there are not worth a look.
//
//   certainIn(text, roots, { rootIn, by, model })   which of these roots stand there as one certain thing: "my kettle", "the kettle again", "she lost a kettle"
//   namesIn(text, roots, rootIn)                    which of them stand there as a name
//   isSpot(place, cameras)                          a place with a name of its own, and no kind of place ("a cafe") and no device
import { EVERYDAY, TALK } from './everyday-words.mjs';
import { rootOf } from './footage/meanings.mjs';

const tokens = (text) => String(text).match(/[\p{L}]+(?:['’][\p{L}]+)?|[^\s\p{L}]+/gu) ?? [];
const WORD = /^\p{L}/u; const ENDS = /[.!?;|]/;
const OWN = /^(?:this|that|these|those|my|your|his|her|our|their|same)$/i; const SEEN_OWN = /^(?:this|that|these|those|same)$/i; const MODEL_OWN = /^same$/i; const ANY = /^(?:a|an|the|some|any|another|every|no)$/i; const AGAIN = /^(?:again|still)$/i;
// What happens to one thing and not to a kind of thing.
const FATE = /^(?:g[ai]ve[ns]?|giving|gift|present|los[et]s?|losing|missing|found|finds?|br[eo]aks?|broken?|breaking|crack(?:s|ed)?|torn|tears?|smash(?:es|ed)?|dent(?:s|ed)?|stolen?|steals?|stealing|forgets?|forgot(?:ten)?|repair(?:s|ed)?|mend(?:s|ed)?|glue[sd]?|made|built|builds?|carve[sd]?|sew(?:s|n|ed)?|knit(?:s|ted)?|won|bur(?:y|ies|ied))$/i;
const FATE_NEAR = 6;
export function certainIn(text, roots, { rootIn, by, model = false }) {
  const w = tokens(text); const own = by === 'said' ? OWN : model ? MODEL_OWN : SEEN_OWN; const out = new Set();
  w.forEach((x, i) => {
    const r = WORD.test(x) ? rootIn(x) : null; if (!r || !roots.includes(r)) return;
    for (let k = 1; k <= 3 && WORD.test(w[i - k] ?? ''); k++) { if (own.test(w[i - k]) || (by === 'said' && /^the$/i.test(w[i - k]))) { out.add(r); return; } if (ANY.test(w[i - k])) break; }
    for (let k = 1; k <= 3 && WORD.test(w[i + k] ?? ''); k++) if (AGAIN.test(w[i + k])) { out.add(r); return; }
    for (const way of [-1, 1]) for (let k = 1; k <= FATE_NEAR && w[i + way * k] !== undefined && !ENDS.test(w[i + way * k]); k++) if (FATE.test(w[i + way * k])) { out.add(r); return; }
  });
  return out;
}
export function namesIn(text, roots, rootIn) {
  const w = tokens(text); return new Set(w.flatMap((x, i) => { const r = i && /^\p{Lu}\p{Ll}/u.test(x) && WORD.test(w[i - 1]) ? rootIn(x) : null; return r && roots.includes(r) ? [r] : []; }));
}
const KINDS_OF_PLACE = new Set('airport alley apartment arcade attic backyard bakery bar basement bookshop bookstore cafe café cafeteria campsite campus canteen castle cathedral cellar chapel cinema classroom club common corridor courtyard diner dorm dormitory driveway elevator farm ferry garage grocery gym harbor harbour hostel inn kiosk laundry lawn library living lobby lodge lounge lookout motel path patio pharmacy pier platform playground plaza pub ranch rooftop salon shelter shop staircase stadium station studio subway supermarket temple terminal terrace theater theatre tram tunnel venue veranda waterfall workshop'.split(' ').flatMap((x) => [x, rootOf(x)]));
const DEVICE = /\b(?:i ?phone|i ?pad|gopro|hero ?\d|dji|osmo|insta ?360|galaxy|pixel \d|camera|canon|nikon|sony|fuji\w*|lumix|drone|device)\b/i;
export function isSpot(place, cameras = []) {
  const p = String(place ?? '').trim(); const low = p.toLowerCase(); if (!p || DEVICE.test(p) || cameras.some((c) => c && c !== 'unknown' && (c.toLowerCase().includes(low) || low.includes(c.toLowerCase())))) return false;
  return tokens(p).some((x) => /^\p{Lu}|^[^\p{Lu}\p{Ll}]/u.test(x) && WORD.test(x) && ![x.toLowerCase(), rootOf(x.toLowerCase())].some((r) => EVERYDAY.has(r) || TALK.has(r) || KINDS_OF_PLACE.has(r)));
}
