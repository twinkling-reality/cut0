// How often cut0 could have told an agent beforehand what the person then said, and how often it would have told them wrong: over the
// histories of made-up people (test/learns-people.mjs), two parts of them kept aside.
//   node scripts/learns-eval.mjs [--seeds 6] [--only <words of a name>] [--aside] [--fresh] [--ways] [--told 2.4] [--hand [--fuss 3] [--unread]] [--before]
// --aside, --fresh: those that were kept aside too, and those who were written after what was wrong with them was seen. --ways: each way as it was found, too.
// --hand: what they want of the length of a shot, and which shot is to go, they do in Final Cut Pro and never say. --fuss: and so many more in each cut,
// longer or shorter to no end. --unread: and nothing is told of what they did there, as before it was read. --before: what cut0 told before it gathered anything.
import * as WAYS from '../src/learned-ways.mjs';
import { occasionsOf } from '../src/learned-seen.mjs';
import { PEOPLE, history, isTheirs } from '../test/learns-people.mjs';
import { added, replay } from './learns-eval/replay.mjs';

const { TOLD, OFFERED, offered } = WAYS;
const args = process.argv.slice(2); const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i < 0 ? d : args[i + 1]; }; const has = (n) => args.includes(`--${n}`);
const SEEDS = Number(opt('seeds', 6)); const only = opt('only', '');
const ends = []; const t = { after: (f) => ends.push(f) };
const waysOf = (o, l) => WAYS.waysOf(has('unread') ? { ...o, list: o.list.filter((x) => x.how !== 'changed') } : o, l);
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '-');
const time = (x) => Date.parse(x.time) || 0;
const sums = { tuned: {}, aside: {}, fresh: {} };
const partOf = (p) => (p.fresh ? 'fresh' : p.aside ? 'aside' : 'tuned'); const FIRST = { tuned: 0, aside: 100, fresh: 200 };
const people = PEOPLE.filter((p) => (partOf(p) === 'tuned' || has(partOf(p))) && p.name.includes(only));
// What cut0 told before it gathered anything: a suggestion made of three rulings on one topic, and the notes that were said more than once.
// Of a later note it told beforehand where one of those is of the same axis and goes the same way.
if (has('before')) {
  const { suggestionsOf } = await import('../src/learning.mjs'); const { ruleHistoryOf } = await import('../src/rule-history.mjs');
  for (const person of people) {
    let sum = {};
    for (let seed = 1; seed <= SEEDS; seed++) {
      const seen = [];
      const { film, truth } = history(t, person, { seed: seed + FIRST[partOf(person)], each: (k, f) => {
        const again = ruleHistoryOf(f.store).read(f.project).notes_again;
        seen[k] = { groups: [...again.map((x) => x.ids), ...suggestionsOf(f.store.db, f.project).map((x) => x.precedents.map((y) => y.id))] };
      } });
      const { list } = occasionsOf(film.store, film.project, { root: film.root }); const by = new Map(list.map((o) => [o.id, o]));
      const n = { said: 0, told: 0, wrong: 0, of_a_way: 0, told_ways: 0 };
      for (const o of list) {
        if (o.by !== 'person' || !(o.nth >= 1)) continue; n.said++; if (truth.get(o.id)) n.of_a_way++;
        const same = seen[o.nth].groups.map((ids) => ids.map((id) => by.get(id)).filter((x) => x && x.axis === o.axis && x.of === o.of)).filter((l) => l.length);
        if (same.some((l) => l.every((x) => x.dir === o.dir))) n.told++; else if (same.length) n.wrong++;
      }
      n.told_ways = seen.reduce((a, x) => a + x.groups.length, 0);
      sum = added(sum, n); while (ends.length) ends.pop()();
    }
    console.log(`${person.name.padEnd(42)} said ${sum.said}, of a way ${sum.of_a_way}, told ${sum.told}, the opposite ${sum.wrong}, groups ${sum.told_ways}`);
    const at = partOf(person); sums[at] = added(sums[at], sum);
  }
  console.log(JSON.stringify(sums)); process.exit(0);
}
console.log(`${'who'.padEnd(42)}${['said', 'told', 'wrong', 'no way', 'told ways', 'untested', 'named', '| offered: theirs', 'narrower', 'wider', 'false', 'first at'].join('  ')}`);
for (const person of people) {
  let sum = {};
  for (let seed = 1; seed <= SEEDS; seed++) {
    const { film, truth } = history(t, person, { seed: seed + FIRST[partOf(person)], hand: has('hand'), fuss: Number(opt('fuss', 0)) });
    const occ = occasionsOf(film.store, film.project, { root: film.root });
    const { steps, ...n } = replay(occ, { least: Number(opt('told', TOLD)), by: { ...WAYS, waysOf } });
    // What of what they said comes from a way of theirs, and could be known at all: from the third time on.
    const real = occ.list.filter((o) => o.by === 'person' && o.nth >= 1 && truth.get(o.id));
    n.of_a_way = real.length;
    // What is offered to them as a rule, once each: whether it is a way they have.
    const had = new Map();
    occ.cuts.forEach((c, k) => { for (const w of waysOf(occ, { until: k + 1 < occ.cuts.length ? time(occ.cuts[k + 1]) : Infinity }).filter(offered)) if (!had.has(w.key)) had.set(w.key, { w, k }); });
    for (const { w, k } of had.values()) { const is = isTheirs(person, w, k); n[is] = (n[is] ?? 0) + 1; if (is === 'theirs' && n.first === undefined) n.first = k + 1; if (has('ways')) console.log(`   ${seed}  after cut ${k + 1}: ${w.key}, ${w.seen} for and ${w.against} against, sure ${w.sure}: ${is}`); }
    // Told, though it is no way of theirs at that time.
    for (const s of steps) for (const w of s.ways) if (isTheirs(person, w, s.k) === 'none') n.not_theirs = (n.not_theirs ?? 0) + 1;
    if (n.first !== undefined) n.with_first = 1;
    sum = added(sum, n);
    while (ends.length) ends.pop()();
  }
  const g = (k) => sum[k] ?? 0;
  console.log(`${person.name.padEnd(42)}${[g('said'), `${g('told')} (${pct(g('told'), g('of_a_way'))})`, g('wrong'), g('not_theirs'), g('told_ways'), g('untested'), `${pct(g('named'), g('could_name'))} in ${pct(g('named_shots'), g('shots'))}`, `| ${g('theirs')}`, g('narrower'), g('wider'), g('none'), g('with_first') ? (g('first') / g('with_first')).toFixed(1) : '-'].map((x) => String(x).padStart(6)).join('  ')}`);
  const at = partOf(person); sums[at] = added(sums[at], sum);
}
for (const [k, s] of Object.entries(sums)) if (s.said) console.log(`${k}: of ${s.said} things said ${s.of_a_way} came from a way of theirs; ${s.told} told beforehand (${pct(s.told, s.of_a_way)}), ${s.wrong} the opposite of what was told; ways told ${s.told_ways}, ${s.untested} never met, ${s.not_theirs ?? 0} no way of theirs. Offered: ${s.theirs ?? 0} theirs, ${s.narrower ?? 0} narrower, ${s.wider ?? 0} wider, ${s.none ?? 0} false. Bars: told ${TOLD}, offered ${OFFERED}.`);
