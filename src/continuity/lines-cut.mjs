// The spoken lines a version cuts into: a shot begins after the first words of a line, or ends before its last ones, and no
// shot of the version has them. What is said of it is what is heard and what is not, never that it is wrong: a line may
// well be cut short on purpose.
//
// A line is what the recogniser wrote down as one, and it counts where the sound gives the times of the two words the cut is
// between (word-times.mjs): by the recogniser's own times the first word of a line begins long before it is said. One short word
// ("And", "So") is not told, nor a line that comes up or goes down slowly.
import { round6 } from '../records.mjs';
import { rangeEntry } from './context.mjs';
import { soundEdge } from './transitions.mjs';

const SLACK_S = 0.06; const SLOW_S = 0.5; const LEAST_LETTERS = 5;
const letters = (words) => { const t = words.map((w) => w[2]).join('').replace(/[^\p{L}\p{N}]/gu, ''); return [...t].reduce((n, c) => n + (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(c) ? 2 : 1), 0); };
const said = (words) => words.map((w) => w[2]).join(' ').trim();

export function checkLinesCut({ mediaActive, isOwner, canSeeSpeech, helpers, sceneNameOf }) {
  if (!canSeeSpeech) return [];
  const uses = mediaActive.filter((it) => (isOwner || !it.held) && !it.soundSaid?.off && (it.audioAsset ?? it.asset)).map((it) => ({ it, asset: it.audioAsset ?? it.asset, from: soundEdge(it, 'in', { mediaActive, helpers }), to: soundEdge(it, 'out', { mediaActive, helpers }) }));
  const range = ({ it, from, to }) => [from?.source ?? (it.audioIn ?? it.sourceIn)?.toNumber() ?? Infinity, to?.source ?? (it.audioOut ?? it.sourceOut)?.toNumber() ?? -Infinity];
  const out = [];
  for (const u of uses) {
    const lines = new Map(); for (const w of helpers.speechInfoOf(u.asset).words) { if (!lines.has(w[3])) lines.set(w[3], []); lines.get(w[3]).push(w); }
    const [a, b] = range(u);
    for (const words of lines.values()) {
      if (words.length < 2) continue;
      const mine = words.filter(([x, y]) => x >= a - SLACK_S && y <= b + SLACK_S); if (!mine.length) continue;
      const heard = ([x, y]) => uses.some((v) => { if (v.asset !== u.asset) return false; const [c, d] = range(v); return x >= c - SLACK_S && y <= d + SLACK_S; });
      for (const [edge, at, slow, lost] of [['in', u.from, u.it.soundSaid?.fadeIn, words.slice(0, words.indexOf(mine[0]))], ['out', u.to, u.it.soundSaid?.fadeOut, words.slice(words.indexOf(mine.at(-1)) + 1)]]) {
        if (!at || slow >= SLOW_S || !lost.length || !(edge === 'in' ? [lost.at(-1), mine[0]] : [mine.at(-1), lost[0]]).every((w) => w[4]) || lost.some(heard) || letters(lost) < LEAST_LETTERS) continue;
        out.push({ asset: u.asset, edge, film_at_s: round6(at.film), source_at_s: round6(at.source), line_in_s: round6(words[0][0]), line_out_s: round6(words.at(-1)[1]), not_heard: said(lost), heard: said(mine), clip: rangeEntry(u.it, sceneNameOf) });
      }
    }
  }
  return out;
}
// One of them in words: which end of which shot, and what is not heard. shot: how the shot is named.
export const lineCutSays = (x, shot) => `${shot} ${x.edge === 'in' ? 'begins' : 'ends'} inside a spoken line: "${x.not_heard}" is not heard, "${x.heard}" is`;
