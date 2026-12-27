// What comes back in what the person said, did and changed (learned-seen.mjs): a way they want things, with what it rests on.
// Nothing here knows a taste: which way, of what and for which shots is read from their own words and from what those shots
// have in common, and it is counted. No model is asked, and nothing is kept.
//
// A way is { key, axis, dir, of, name, sign, seen, against, ids, places, cuts, sure, least, most, last, ... }:
//   sign    what the shots it holds for have ({ key: 'face', is: true }), or null where it holds for all
//   sure    how much more likely this is one way of theirs than single notes that fell the same by chance (a logarithm)
//   from    how long those shots were as they said it, { least, most, mostly }: mostly, what three of four of them did not go past; null
//           where that is known of too few of them, as where they spoke of stretches
//   before  whether they asked for the opposite too, earlier than what is counted here, where nothing that is counted goes against it
//
// How sure: every one that goes this way counts for it, every one against it far more. That these shots have a thing in
// common counts by how rare that is among the shots of the film and among all they say something of, less how many things
// were tried and of how many things they said something at all. So "longer" three times of three faces is much where one shot in five has a face, and nothing where all have.
export const FEWEST = 3;
// How sure it has to be to be told to an agent: four of them and nothing against, or three with something rare in common.
// And to be offered to the person as a rule. Taken on made-up people (scripts/learns-eval); what it does for those kept aside is what counts.
export const TOLD = 2.3;
export const OFFERED = 3.5;
// Somebody who has a way still says the opposite of a shot now and then.
const KEEPS_TO_IT = 0.9;
const FOR = Math.log(KEEPS_TO_IT / 0.5);
const AGAINST = Math.log((1 - KEEPS_TO_IT) / 0.5);
// What they changed by hand has no words: a shot is also made shorter so that the next one falls right. It counts for less, and against a way as much as a word.
const BY_HAND = 0.7;
// The most that counts of one version: ten shots made shorter at one sitting are not ten times said.
const MOST_OF_ONE = 3;
// What is only seen of them, thrown out or kept, says something where the shots have a thing in common, and nothing without.
const NEEDS_SIGN = new Set(['in']);
const PLACED = /^(?:opening|ending|begins|ends|in .*)$/;
// Of what the axis is: these go by the shot, and can hold for some shots and not for others.
const OF_A_SHOT = (o) => o.of === 'here' || o.of === 'voice' || o.of === 'song' || o.of === 'sound';

// What is known of every shot that was read, whatever is in it.
const PLAIN = new Set(['face', 'people', 'speech', 'photo']);
// By how much a thing they have in common has to say more than the next one.
const CLEARLY = 0.7;
// How often a thing is named by chance.
const A_WORD = 0.1;
const said = (text) => String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// Nobody in it has no face in it either: the two say one thing.
const sameSign = (a, b) => a.key === b.key || [a.key, b.key].sort().join(' ') === 'face people';

const groupOf = (o) => `${o.axis} ${o.of}`;
// What is seen in a shot nobody looked at is not known, as whether there is a face in it is not (learned-seen.mjs, signsOf).
const lookedAt = (signs) => 'face' in signs;
const known = (o, sign) => (sign.word ? (o.words.size ? o.words.has(sign.key) : null) : sign.key.startsWith('seen ') ? (lookedAt(o.signs) ? o.signs[sign.key] === true : null)
  : sign.key.startsWith('in ') ? (Object.keys(o.signs).length ? o.signs[sign.key] === true : null) : o.signs[sign.key] ?? null);
export const hasSign = (signs, sign) => (!sign ? true : sign.word ? Object.keys(signs).some((k) => k === `seen ${sign.key}`) || (sign.key === 'face' && signs.face === true) ? true : null : known({ signs, words: new Set() }, sign));

// The last of these that count, no more than a few of one version, and each place once. over: in which versions each of them was said.
const versionOf = (o) => o.cut ?? String(o.time).slice(0, 10);
function counted(all, over) {
  const by = new Map(); const places = new Map(); const out = [];
  for (const o of [...all].reverse()) {
    const v = `${o.cut ?? o.time} ${o.how === 'changed'}`; const n = by.get(v) ?? 0;
    const p = `${o.key} ${o.dir}`;
    if (o.key && places.has(p)) over.get(places.get(p)).add(versionOf(o));
    if (n >= MOST_OF_ONE || (o.key && places.has(p))) continue;
    by.set(v, n + 1); places.set(p, o); over.set(o, new Set([versionOf(o)])); out.push(o);
  }
  return out.reverse();
}

// How sure it is that `list` (all of one axis and thing, the oldest first) goes `dir`; from the last turn of theirs on, where they
// changed their mind and have said it four times since.
function wayOf(list, dir) {
  const score = (l) => l.reduce((n, o) => n + (o.dir === dir ? FOR * (o.how === 'changed' ? BY_HAND : 1) : AGAINST), 0);
  const whole = { list, sure: score(list) };
  const turn = list.findLastIndex((o) => o.dir !== dir);
  const since = list.slice(turn + 1);
  return turn >= 0 && since.length > FEWEST && score(since) - FOR > whole.sure ? { list: since, sure: score(since) - FOR, turned: list[turn] } : whole;
}

// The signs that can be tried: what a shot among them has or has not, what stands in their words.
function signsIn(list) {
  const out = new Map();
  for (const o of list) {
    for (const [k, v] of Object.entries(o.signs)) if (typeof v === 'boolean') { const plain = !/^(?:seen|in) /.test(k); if (v || (plain && ['face', 'people', 'speech'].includes(k))) out.set(`${k} ${v}`, { key: k, is: v }); }
    for (const w of o.words) out.set(`word ${w}`, { key: w, is: true, word: true });
  }
  return [...out.values()];
}

// occasions: { list, cuts } (learned-seen.mjs). until: what was there before this time alone. by: whose of what is only changed counts.
// Returns the ways, the surest first; each at most once by what it is of.
export function waysOf({ list: all, cuts }, { until = null, changed = 'person', least = TOLD } = {}) {
  const before = (x) => until === null || (Date.parse(x.time) || 0) < until;
  const list = all.filter((o) => before(o) && (o.how !== 'changed' || o.by === 'person' || (changed === 'all' && !o.answered)));
  const shots = cuts.filter((c) => before(c)).slice(-3).flatMap((c) => c.shots);
  const groups = new Map();
  for (const o of list) { const k = groupOf(o); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(o); }
  const out = []; const over = new Map();
  // Somebody who says much of many things says three of one that fall the same by chance: how many things were looked through is taken off.
  const looked = Math.log(Math.max(1, [...groups.values()].filter((l) => l.length >= FEWEST).length));
  for (const [key, whole] of groups) {
    const group = counted(whole, over);
    if (group.length < FEWEST) continue;
    const others = list.filter((o) => groupOf(o) !== key);
    // Thrown out is a shot for what is in it, and not for where it stands.
    const cands = (NEEDS_SIGN.has(group[0].axis) ? signsIn(group).filter((s) => s.word || !PLACED.test(s.key)) : OF_A_SHOT(group[0]) ? signsIn(group) : [])
      // A word says what is in a shot. Of a sound it says why.
      .filter((s) => !s.word || group[0].of === 'here');
    // How many of a kind were tried is taken off: the few that are always known, the words for what is seen, their own words.
    const tried = (s) => cands.filter((c) => Boolean(c.word) === Boolean(s.word) && c.key.startsWith('seen ') === s.key.startsWith('seen ')).length;
    for (const dir of [1, -1]) {
      const mine = group.filter((o) => o.dir === dir);
      if (mine.length < FEWEST) continue;
      const found = [];
      const take = (x) => { if (enough(x, dir)) found.push(x); };
      if (!NEEDS_SIGN.has(group[0].axis)) take({ sign: null, ...wayOf(group, dir) });
      for (const sign of cands) {
        const of = group.filter((o) => known(o, sign) === sign.is);
        const w = wayOf(of, dir);
        const [k, m] = [w.list.filter((o) => o.dir === dir).length, mine.filter((o) => known(o, sign) === !sign.is).length];
        // The same sentence again is a way of speaking: a word they have for a thing comes in other ones.
        if (k < FEWEST || (sign.word && new Set(w.list.filter((o) => o.dir === dir).map((o) => said(o.text))).size < FEWEST)) continue;
        // How often this is there anyway: among the shots of the film, and among all else they say something of.
        const share = (l, has) => { const v = l.map(has).filter((x) => x !== null); return { n: v.length, of: v.filter((x) => x === sign.is).length }; };
        const film = share(shots, (s) => known({ signs: s.signs, words: new Set() }, sign));
        const rest = share([...others, ...group.filter((o) => o.dir !== dir)], (o) => known(o, sign));
        // Few of those say little: they are weighed with what the film has.
        const has = sign.word ? A_WORD : (film.of + 0.5) / (film.n + 1);
        const usual = Math.min(0.98, Math.max(has, (rest.of + 4 * has) / (rest.n + 4)));
        const q = Math.max(usual, (k + 0.5) / (k + m + 1));
        const more = k * Math.log(q / usual) + m * Math.log((1 - q) / (1 - usual));
        // Where most of them are of one kind and the others are few, it is not known yet whether it holds for the others too.
        take({ sign, ...w, alone: PLAIN.has(sign.key) && !sign.word && more >= 1, sure: w.sure + more - Math.log(Math.max(1, tried(sign))) - (PLAIN.has(sign.key) || sign.word ? 0 : 1) });
      }
      found.sort((a, b) => b.sure - a.sure);
      for (const x of found) x.sure -= looked;
      const [best] = found;
      if (!best || best.sure < least) continue;
      // Another thing these shots have in common could as well be what it is about: told, and not offered as a rule yet.
      const rival = best.sign ? found.find((x) => x !== best && x.sign && !sameSign(x.sign, best.sign) && best.sure - x.sure < CLEARLY) : found.find((x) => x.alone);
      const before = best.list.every((o) => o.dir === dir) && whole.some((o) => o.dir !== dir && (!best.sign || known(o, best.sign) === best.sign.is));
      out.push(told({ ...best, rival: rival?.sign ?? null, before }, dir, key));
    }
  }
  // Two that go against each other of the same shots: the surer one.
  out.sort((a, b) => b.sure - a.sure);
  return out.filter((w, i) => !out.slice(0, i).some((o) => o.axis === w.axis && o.of === w.of && (o.dir === w.dir || (o.sign?.key ?? null) === (w.sign?.key ?? null) && (o.sign?.is ?? null) === (w.sign?.is ?? null))));

  // Three places at the least, in two versions; and not the newest two of them against it, which is where it holds no more.
  function enough({ list: l }, dir) {
    const it = l.filter((o) => o.dir === dir);
    return new Set(it.map((o) => o.key ?? o.id)).size >= FEWEST && new Set(it.flatMap((o) => [...over.get(o)])).size >= 2 && l.slice(-2).some((o) => o.dir === dir);
  }
}

function told({ sign, list, sure, turned = null, rival = null, before = false }, dir, key) {
  const [mine, not] = [list.filter((o) => o.dir === dir), list.filter((o) => o.dir !== dir)];
  const of = mine.map((o) => o.then).filter(Number.isFinite).sort((a, b) => (a - b) * dir);
  const { axis, of: what } = mine[0];
  const names = mine.map((o) => o.name).filter(Boolean);
  return {
    key: `${axis}:${what}:${dir > 0 ? 'more' : 'less'}${sign ? `:${sign.word ? 'word ' : ''}${sign.key}${sign.is ? '' : ':not'}` : ''}`.replace(/\s+/g, '-'),
    group: key, axis, dir, of: what, name: names.length === mine.length && names.every((n) => n === names[0]) ? names[0] : null,
    sign, sure: Math.round(sure * 100) / 100, rival, seen: mine.length, against: not.length, before, on: mine, not, turned,
    from: of.length >= FEWEST ? { least: Math.min(...of), most: Math.max(...of), mostly: of[Math.floor(0.75 * (of.length - 1))] } : null, last: mine.at(-1).time,
  };
}

// Whether it is one to ask them about: often enough, and clear what it holds for. Of the many things that are seen in a clip, and of the places in a film, three
// shots share one by chance too often: there it takes a fourth. A face, somebody who speaks or a word of theirs needs none.
const byChance = ({ sign }) => Boolean(sign) && !sign.word && !PLAIN.has(sign.key);
export const offered = (way) => way.sure >= OFFERED && !way.rival && way.seen >= FEWEST + (byChance(way) ? 1 : 0);

// The shots of a cut a way is about, that are as they were when the person said so: { index, at_s, part, long }.
export function shotsFor(way, shots) {
  if (way.of !== 'here' || way.axis !== 'long' || !way.from) return [];
  return shots.filter((s) => s.shown !== false && (!way.sign || hasSign(s.signs, way.sign) === way.sign.is) && (way.dir > 0 ? s.long <= way.from.mostly + 0.05 : s.long >= way.from.mostly - 0.05));
}
// Whether an occasion is of what a way is about: true, false, or null where nobody can say.
export const isOf = (way, o) => (groupOf(o) !== way.group ? false : way.sign ? (known(o, way.sign) === null ? null : known(o, way.sign) === way.sign.is) : true);
