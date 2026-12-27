// The history of a film once more, in order: before each cut, what would cut0 have told the agent of how the person wants it; and what did
// they say or do of that very cut. Numbers alone come out of it, no word and no name.
//
//   said      times they said or did something that goes a way, of the second cut and after
//   told      of those, how often that way was told before the cut was made
//   named     of those told, how often the very shot was among those it named
//   wrong     how often they asked for the opposite of what was told, of a shot it was about
//   plain     what the plainest guess would have done: as they had it last time of that thing, whatever the shot
//   told_ways how often a way was told before a cut, counted once for each cut; untested: of those, how often they said nothing of it
import { hasSign, isOf, shotsFor, waysOf } from '../../src/learned-ways.mjs';

const time = (x) => Date.parse(x.time) || 0;
// occasions: { list, cuts }. by: the learned-ways.mjs that is measured, if not this one. of: which occasions are held against it, those of the person or what is another in the cuts.
export function replay(occasions, { changed = 'person', least, of = (o) => o.by === 'person', from = 1, by = { isOf, shotsFor, waysOf } } = {}) {
  const { list, cuts } = occasions;
  const out = { cuts: cuts.length, said: 0, told: 0, named: 0, could_name: 0, wrong: 0, told_ways: 0, tested: 0, untested: 0, named_shots: 0, shots: 0, plain_told: 0, plain_wrong: 0 };
  const steps = [];
  cuts.forEach((c, k) => {
    if (k < from) return;
    const ways = by.waysOf(occasions, { until: time(c), changed, ...(least === undefined ? {} : { least }) });
    const here = list.filter((o) => of(o) && (o.how === 'changed' && o.by === 'agent' ? o.nth === k : o.nth === k || (o.nth === null && time(o) > time(c) && !(cuts[k + 1] && time(o) >= time(cuts[k + 1])))));
    const met = new Set();
    for (const o of here) {
      // Which shot was thrown out is no way by itself: it is counted where one was told of it.
      out.said++;
      const last = list.findLast((x) => time(x) < time(c) && of(x) && x.axis === o.axis && x.of === o.of);
      if (last) out[last.dir === o.dir ? 'plain_told' : 'plain_wrong']++;
      const about = ways.filter((w) => by.isOf(w, o) === true);
      const right = about.find((w) => w.dir === o.dir);
      if (right) {
        out.told++; met.add(right);
        const names = by.shotsFor(right, c.shots);
        if (right.axis === 'long' && right.of === 'here' && c.shots.length) { out.could_name++; if (names.some((s) => s.key === o.key)) out.named++; }
      } else if (about.length) { out.wrong++; met.add(about[0]); }
    }
    out.told_ways += ways.length; out.tested += met.size; out.untested += ways.length - met.size;
    for (const w of ways) if (w.axis === 'long' && w.of === 'here') { out.named_shots += by.shotsFor(w, c.shots).length; out.shots += c.shots.length; }
    steps.push({ k, ways, here });
  });
  return { ...out, steps };
}
export const added = (a, b) => { const out = { ...a }; for (const [k, v] of Object.entries(b)) if (typeof v === 'number') out[k] = (out[k] ?? 0) + v; return out; };
export { hasSign };
