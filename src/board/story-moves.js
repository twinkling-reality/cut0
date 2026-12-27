// What a change does to a story, worked out in the page so that it stands there the moment it is made (story-page.js);
// cut0 keeps it and has the last word (/api/board/story/stories). And which other place belongs to one, which seconds
// stand for a happening, what to play so that a change is heard, and what fits the words somebody searches for. No page
// and no request in here.

const arr = (x) => (Array.isArray(x) ? x : []);
const bare = (happening) => ({ happening, job: null, feel: null, why: null, technique: null, to: null, instead: [], take: null });

// Each place with a name of its own: its happening, and where the same one stands in a story again (it comes back in a later
// part of a cut) that with ~2, ~3.
export function keyed(moments) {
  const seen = new Map();
  return arr(moments).map((m) => { const n = (seen.get(m.happening) ?? 0) + 1; seen.set(m.happening, n); return { ...m, key: n > 1 ? `${m.happening}~${n}` : m.happening }; });
}
export const happeningOf = (key) => String(key ?? '').split('~')[0];
// How well things go at each happening, as the stories say it: Map(happening -> feel), an agent's word before theirs. A place
// where nobody said it stands as high as what happens there stands elsewhere, so that a story begun from nothing rises
// and falls from its first picture on, and another order is seen to be another one.
export function feltIn(stories) {
  const out = new Map();
  for (const s of [...arr(stories)].sort((a, b) => (a.state === 'yours') - (b.state === 'yours'))) for (const m of arr(s.moments)) if (Number.isFinite(m.feel) && !out.has(m.happening)) out.set(m.happening, m.feel);
  return out;
}
const placeIs = (list, key) => list.findIndex((m) => (m.key ?? m.happening) === key);

// The seconds that play for a happening: those taken in this story, else its best ones.
export const takeOf = (x, moment = null) => moment?.take ?? x?.best ?? null;
// Those of one clip: around where it is seen what happens, or its middle.
const SECONDS = 4.5;
export function takeOfClip(clip) {
  const s = Number(clip.s) || SECONDS;
  const at = Number.isFinite(clip.at_s) ? clip.at_s : s / 2;
  const from = Math.max(0, Math.min(at - SECONDS / 2, s - SECONDS));
  return { asset: clip.asset, in_s: Math.round(from * 100) / 100, out_s: Math.round(Math.min(s, from + SECONDS) * 100) / 100 };
}

// `what` (put, out, swap, move, take, set) done to story `id`: { story, stories }, and story null where it changes nothing.
// One of an agent stays as it is: the first change to it makes one of their own beside it, a later one goes on in that.
export function changed(stories, id, what, titleOf = (x) => x) {
  const none = { story: null, stories };
  const s = stories.find((x) => x.id === id);
  if (!s) return none;
  const own = s.state === 'yours' ? s : stories.find((x) => x.state === 'yours' && x.from === s.id);
  const base = own ?? { ...s, id: `new:${s.id}`, state: 'yours', from: s.id, changed: null, chosen: false };
  const done = act(base.moments, what, titleOf);
  if (!done) return none;
  // What cut0 measured of the order was of the one before.
  const story = { ...base, moments: done.moments, measured: [], changed: { what: [...arr(base.changed?.what), done.said], heard: false } };
  const list = own ? stories.map((x) => (x === own ? story : x)) : stories.flatMap((x) => (x === s ? [s, story] : [x]));
  return { story, stories: list };
}
function act(moments, { do: what, happening, at, for: other, take, place, ...said }, titleOf) {
  // `place`: which of them, where it stands there twice.
  const i = moments[place]?.happening === happening ? place : moments.findIndex((m) => m.happening === happening);
  const list = [...moments];
  if (what === 'put') { if (i >= 0) return null; list.splice(at ?? list.length, 0, bare(happening)); return { moments: list, said: `${titleOf(happening)} put in` }; }
  if (i < 0) return null;
  if (what === 'out') { list.splice(i, 1); return { moments: list, said: `${titleOf(happening)} taken out` }; }
  if (what === 'move') { if (at === i) return null; const [m] = list.splice(i, 1); list.splice(at, 0, m); return { moments: list, said: `${titleOf(happening)} moved` }; }
  if (what === 'take') { list[i] = { ...list[i], take }; return { moments: list, said: `Another clip of ${titleOf(happening)}` }; }
  // What they say of a place: what it is for (`job`), how well things go there (`feel`).
  if (what === 'set') {
    if (Object.keys(said).every((k) => list[i][k] === said[k])) return null;
    list[i] = { ...list[i], ...said };
    return { moments: list, said: said.job ? `${titleOf(happening)}: ${said.job}` : said.feel === undefined ? `${titleOf(happening)}, said otherwise` : `${titleOf(happening)} goes ${said.feel < (moments[i].feel ?? 0) ? 'worse' : 'better'}` };
  }
  if (what !== 'swap' || moments.some((m) => m.happening === other)) return null;
  // The place keeps what it is for; why that one stood there was said of that one.
  list[i] = { ...list[i], happening: other, why: null, take: null, instead: [happening, ...arr(list[i].instead).filter((x) => x !== other)] };
  return { moments: list.map((m) => (m.to === happening ? { ...m, to: other } : m)), said: `${titleOf(other)} in place of ${titleOf(happening)}` };
}

// The same place in two stories of which one was made from the other, so that both can be played one after the other:
// { mine, was }, the moments around it in each. null where nothing is different there.
const MOST_AROUND = 5;
export function bothAt(mine, was, id) {
  const has = (list, m) => list.some((x) => x.happening === m.happening);
  const same = (a, b) => a.length === b.length && a.every((m, k) => m.happening === b[k].happening && m.take?.asset === b[k].take?.asset);
  const next = (list, i) => list.slice(Math.max(0, i - 1), i + 2);
  // The stretch of `list` that stands where `i` stands in `other`: between the two nearest beside it that both have.
  const stretch = (other, i, list) => {
    const [a, b] = [other.slice(0, i).findLast((m) => has(list, m)), other.slice(i + 1).find((m) => has(list, m))];
    const [from, to] = [a, b].map((m) => (m ? list.findIndex((x) => x.happening === m.happening) : -1));
    if (from < 0 && to < 0) return [];
    if (from < 0) return list.slice(Math.max(0, to - 1), to + 1);
    if (to < from) return list.slice(from, from + 2);
    return to - from < MOST_AROUND ? list.slice(from, to + 1) : [...list.slice(from, from + MOST_AROUND - 1), list[to]];
  };
  const [i, k] = [mine, was].map((list) => placeIs(list, id));
  if (i < 0 && k < 0) return null;
  const out = { mine: i >= 0 ? next(mine, i) : stretch(was, k, mine), was: k >= 0 ? next(was, k) : stretch(mine, i, was) };
  return same(out.mine, out.was) || !out.mine.length || !out.was.length ? null : out;
}
// A technique of two places with it and without it: `one` and what it stands with, one after the other; and the later of
// the two as it would come if the earlier were not in the story.
export function withAndWithout(moments, one, other) {
  const [a, b] = moments.filter((m) => m === one || m === other);
  if (!b) return { with: [a].filter(Boolean), without: null };
  const before = moments.slice(0, moments.indexOf(b)).findLast((m) => m !== a);
  return { with: [a, b], without: before ? [before, b] : [b] };
}

// The place among all moments that a place among those that can be seen is (one whose happening is gone is not drawn).
export function laterOf(all, seen, at) {
  if (at >= seen.length) return all.length;
  return placeIs(keyed(all), seen[at].key ?? seen[at].happening);
}
// The other place of a technique: what this one sets up or answers, what says so of this one, else the nearest place that
// does the same.
export function partnerOf(moments, key) {
  const i = placeIs(moments, key);
  const m = moments[i];
  if (!m) return null;
  const direct = moments.find((x) => x.happening === m.to) ?? moments.find((x) => x.to === m.happening);
  if (direct) return direct;
  const like = moments.map((x, k) => ({ x, d: Math.abs(k - i) })).filter(({ x }) => x !== m && x.technique && x.technique.id === m.technique?.id).sort((a, b) => a.d - b.d)[0];
  return like?.x ?? null;
}

// What a story does with what they said of the shots: { out, in }, the happenings of which they keep a shot and that are not in it,
// and those of which it plays a stretch they turned down. `said`: { kept, down }, each Map(happening -> [{ asset, in_s, out_s }]).
export function against(moments, { kept, down }, playsOf) {
  const has = new Set(moments.map((m) => m.happening));
  const over = (x, t) => !x.asset || !t || (x.asset === t.asset && (!Number.isFinite(x.in_s) || Math.min(t.out_s, x.out_s) - Math.max(t.in_s, x.in_s) > 0.2));
  return { out: [...kept.keys()].filter((id) => !has.has(id)), in: moments.filter((m) => !kept.has(m.happening) && arr(down.get(m.happening)).some((x) => over(x, playsOf(m)))).map((m) => m.happening) };
}

// What cut0 measured of an order (`measured` of a story), with the places called by what they are for and not by a number: what
// sets something up and stands behind it now, and, in one of theirs, three or more that go about alike one after the other.
export function saidOfOrder(story, nameOf) {
  const of = (n) => { const m = story.moments[n - 1]; return m ? `\u201c${m.job ?? nameOf(m.happening)}\u201d` : 'something'; };
  const alike = (x) => /^Places /.test(x.line);
  // Two places that belong together say it of each other: once is enough.
  const pairs = new Set();
  const once = (x) => { const pair = [...x.places].sort((a, b) => a - b).join(); return alike(x) || x.places.length < 2 || (!pairs.has(pair) && !!pairs.add(pair)); };
  return arr(story?.measured).filter((x) => once(x) && (!alike(x) || (story.state === 'yours' && x.places[1] - x.places[0] > 1))).sort((a, b) => alike(a) - alike(b))
    .map((x) => x.line.replace(/^Places (\d+) (to|and) (\d+)/, (_, a, word, b) => `${of(a)} ${word} ${of(b)}`).replace(/\bplace (\d+)/gi, (_, n) => of(n)));
}

// What was done to a story, in short (`changed.what`): the steps of one picture along the line, one after another, are one move,
// and one that came back to where it stood is none. What was put in and then moved was put in, and what was put in and taken out again
// is neither. Neither places nor how well it goes have numbers on the page.
export function inShort(what) {
  const out = []; const lines = arr(what); const of = (x, how) => (x.endsWith(` ${how}`) ? x.slice(0, -how.length - 1) : null); const gone = new Set();
  const put = new Map(); // what was put in, and where in the list that is said
  lines.forEach((x, i) => { const [a, b] = [of(x, 'put in'), of(x, 'taken out')]; if (a) put.set(a, i); else if (b && put.has(b)) { gone.add(put.get(b)); gone.add(i); put.delete(b); } else { const m = /^(.+) moved(?: from place \d+ to place \d+)?\.?$/s.exec(x); if (m && put.has(m[1])) gone.add(i); } });
  for (const text of lines.filter((_, i) => !gone.has(i))) {
    const m = /^(.+) moved(?: from place (\d+) to place (\d+))?\.?$/s.exec(text);
    const was = out.at(-1);
    if (m && was?.of === m[1]) was.to = m[3] ?? null;
    else out.push(m ? { of: m[1], from: m[2] ?? null, to: m[3] ?? null } : { text: text.replace(/(well|wrong) \(-?[\d.]+\)/g, '$1') });
  }
  return out.filter((x) => x.text || !x.from || x.from !== x.to).map((x) => x.text ?? `${x.of} moved`);
}

// The story the newest cut was made of (`laid_from` of the cut's own), and whether it is still what was cut: { story, cut, same,
// since, stays }, or null. `same`: the cut has its places in its order. `since`: it was changed after the cut was sent, and is another
// one now. `stays`: it is what was made, as it is or with less or more in it; not where the cut went on until most of either is
// not in the other.
export function madeOf(stories) {
  const cut = arr(stories).find((s) => s.state === 'in the film' && s.laid_from);
  const story = cut && stories.find((s) => s.id === cut.laid_from);
  if (!story) return null;
  const [mine, its] = [arr(story.moments), arr(cut.moments)];
  const order = mine.length === its.length && mine.every((m, i) => m.happening === its[i].happening);
  // One that was changed this moment has no times yet (changed). In the order it was cut in with the clips that play there it is what it was.
  const later = !!story.changed && (!Array.isArray(story.changed.steps) || story.changed.steps.some((x) => Date.parse(x.time) > Date.parse(cut.by?.time)));
  const since = later && !(order && mine.every((m, i) => !m.take?.asset || m.take.asset === its[i].take?.asset));
  const [a, b] = [mine, its].map((list) => new Set(list.map((m) => m.happening)));
  const both = [...a].filter((id) => b.has(id)).length;
  return { story, cut, same: order && !since, since, stays: !since && (order || both * 2 > Math.max(a.size, b.size)) };
}
// What such a cut has not of its story, and what it has besides: { out, in }, happenings.
export const cutOtherwise = ({ story, cut }) => { const { out, in: more } = otherwise(story, cut); return { out, in: more }; };
// What one story has not of another, what it has besides, and whether what is in both stands in another order.
export const otherwise = (was, now) => {
  const [a, b] = [was, now].map((s) => [...new Set(arr(s.moments).map((m) => m.happening))]); const [both, its] = [a.filter((id) => b.includes(id)), b.filter((id) => a.includes(id))];
  return { out: a.filter((id) => !b.includes(id)), in: b.filter((id) => !a.includes(id)), moved: both.some((id, i) => id !== its[i]) };
};

// What fits the words: every word of it begins one in what is known of a happening (what it is called, what happens, its
// clips, its place, who is in it). null where nothing is searched for.
const words = (t) => String(t ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
export function finder(happenings) {
  const of = new Map();
  const known = (x) => {
    if (!of.has(x)) of.set(x, [...new Set(words([x.title, x.what, x.feels, x.place, ...arr(x.comes_back), ...arr(x.who).flatMap((w) => [w.name, w.looks]), ...arr(x.clips).flatMap((c) => [c.what, c.how, c.file, ...arr(c.words)])].filter(Boolean).join(' ')))]);
    return of.get(x);
  };
  return (text) => {
    const asked = words(text);
    if (!asked.length) return null;
    return new Set(happenings.filter((x) => { const has = known(x); return asked.every((w) => has.some((y) => y.startsWith(w))); }).map((x) => x.id));
  };
}
