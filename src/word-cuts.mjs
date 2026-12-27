// Where a version cuts inside a spoken word, for the owner's rule that says never to (learning.mjs
// word.cut): the cuts the checks of the film find (continuity/transitions.mjs), each at its shot, less
// those he said are fine as they are. What is said stays with who may read it: without speech there is
// no answer, which is not the same as none.
import { continuityOf } from './continuity.mjs';
import { helpersOf } from './continuity/context.mjs';
import { filmNow } from './compare.mjs';
import { FILM } from './scenes.mjs';

const SAME_PLACE_S = 0.05;
const near = (a, b) => Math.abs(a - b) <= SAME_PLACE_S;

// Who may be told where a word is cut: the owner, and a reader what people say is shared with. A reader that
// does not say whether it is, is not.
export const hearsWords = (reader, project) => !!reader?.owner || reader?.speechSeen?.(project, 'P') === true;

// shots: those of the same version or part (shots.mjs). Gives { cuts, unread, unsaid, looked }, or null for a
// reader what is said is not shared with.
//   cuts    [{ shot, edge, at_s, clip, source_at_s, word_in_s, word_out_s, word, voice }]: at_s counts as the shots do; voice:
//           a voice is heard there and no word of it was understood
//   unread  the shots whose clip was never listened to, or whose words have no times where they begin or end, and
//   unsaid  those of them with words of which nothing says where their sound is cut: the file of a followed
//           version tells where its picture is cut, and the sound may run on under that
//   looked  how many shots have speech whose times are known: where such a cut could be
export function wordCutsOf(store, project, ref, shots, reader) {
  if (!hearsWords(reader, project)) return null;
  const part = ref === FILM || /^sc\d+(?:-\d+)?$/.test(ref);
  const checked = continuityOf(store, project, { ...(part ? { scene: ref === FILM ? null : ref } : { version: ref }), reader });
  const shotsLike = (r, asset = null) => shots.filter((s) => (s.clip === r.asset || s.clip === asset) && near(s.source_in_s, r.source_in_s) && near(s.source_out_s, r.source_out_s));
  const cuts = [];
  const used = new Set();
  for (const x of checked.mid_word_cut) {
    const mine = shotsLike(x.clip, x.asset);
    const s = mine.find((y) => near(y.film_in_s, x.clip.film_in_s)) ?? mine.find((y) => !used.has(`${y.index} ${x.edge}`));
    if (!s) continue;
    used.add(`${s.index} ${x.edge}`);
    cuts.push({
      shot: s, edge: x.edge, at_s: Math.round((x.film_at_s - x.clip.film_in_s + s.film_in_s) * 1e6) / 1e6,
      clip: x.asset, source_at_s: x.source_at_s, word_in_s: x.word_in_s, word_out_s: x.word_out_s, word: x.word ?? null, ...(x.voice ? { voice: true } : {}),
    });
  }
  const now = filmNow(store, project, reader);
  const helpers = helpersOf(now.ctx);
  // Written down, or not: where no speech was heard in a clip at all there is nothing to write down.
  const listened = store.db.prepare("SELECT 1 FROM runs WHERE project = ?1 AND asset = ?2 AND extractor = 'cut0.speech' UNION ALL "
    + "SELECT 1 FROM observations WHERE project = ?1 AND asset = ?2 AND name = 'sound.speech' AND json_array_length(value, '$.spans') = 0 LIMIT 1");
  const silent = new Set(checked.sound_unsaid.flatMap((r) => shotsLike(r).map((s) => s.index)));
  const unsaid = [];
  const unread = [];
  let looked = 0;
  for (const s of shots) {
    const asset = store.getAsset(s.clip);
    if (!asset || asset.type !== 'video' || asset.audio === null) continue;
    if (silent.has(s.index)) { unsaid.push(s.index); unread.push(s.index); continue; }
    const { words, spans, voice } = helpers.speechInfoOf(s.clip);
    const inLine = (t) => spans.some(([a, b]) => t > a + SAME_PLACE_S && t < b - SAME_PLACE_S);
    if ([...words, ...(voice ?? [])].some(([a, b]) => a < s.source_out_s && b > s.source_in_s)) looked++;
    else if (words.length || voice?.length) continue;
    else if (spans.length ? inLine(s.source_in_s) || inLine(s.source_out_s) : !listened.get(project, s.clip)) unread.push(s.index);
  }
  return { cuts, unread, unsaid, looked };
}
