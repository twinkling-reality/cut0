// Who is meant by how somebody is described: "the bald one in orange" is P3 where P3 is the only one on the list it can be.
// Whoever writes a line forgets the key now and then, two who look at once describe the same man in two ways, and a person's
// own words name nobody by key.
const list = (s) => new Set(s.split(' '));
const COLOURS = list('red orange yellow green blue purple pink brown black white grey silver gold beige turquoise striped checked floral');
const HAIR = list('hair haired curl curls curly ponytail bun buns braid braids plait plaits fringe'); const HAIR_ITSELF = { blond: 'blond', blonde: 'blond', ginger: 'red', redhead: 'red', brunette: 'brown', bald: 'none', hairless: 'none' };
const BODY = list('coat jacket shirt tshirt top dress jumper sweater hoodie vest suit parka anorak raincoat tee pullover cardigan blouse fleece uniform apron');
const HAT = list('hat cap beanie bobble helmet hood'); const ALONE = { beard: 'beard', bearded: 'beard', moustache: 'moustache', mustache: 'moustache', glasses: 'glasses', spectacles: 'glasses', sunglasses: 'glasses', headscarf: 'headscarf' };
const THINGS = list('scarf boots shoes trousers jeans shorts skirt gloves backpack bag sandals socks'); const AGE = { old: 'old', older: 'old', elderly: 'old', young: 'young', younger: 'young', little: 'young' };
const HUE = { gray: 'grey', greying: 'grey', violet: 'purple', maroon: 'red', navy: 'blue', teal: 'turquoise', cream: 'white', golden: 'gold', khaki: 'green', plaid: 'checked' }; const OF_NO_WEIGHT = list('light dark pale bright long short tall small big round straight thick thin tied');
const SEX = { man: 'm', guy: 'm', boy: 'm', gentleman: 'm', bloke: 'm', woman: 'f', girl: 'f', lady: 'f' }; const SOMEONE = new Set([...Object.keys(SEX), 'one', 'person', 'kid', 'child', 'teenager']);
const hue = (w) => HUE[w] ?? w; const looks = (w) => COLOURS.has(hue(w)) || HAIR.has(w) || w in HAIR_ITSELF || BODY.has(w) || HAT.has(w) || w in ALONE || THINGS.has(w) || w in AGE || OF_NO_WEIGHT.has(w);
const BETWEEN = list('with in and the a an wearing');

// What a description says of somebody, whatever the order: { sex, is: Map of hair, hat, body and so on to a colour, or to true }.
function traits(text) {
  const is = new Map(); let sex = null; let held = []; const put = (k, v) => { if (!is.has(k) || is.get(k) === true) is.set(k, v); };
  const give = (k) => { put(k, held.length ? held.join(' ') : true); held = []; }; const words = [...String(text ?? '').toLowerCase().matchAll(/\p{L}+/gu)].map((m) => m[0]);
  words.forEach((w, i) => {
    if (COLOURS.has(hue(w))) held.push(hue(w)); else if (w in HAIR_ITSELF) { put('hair', HAIR_ITSELF[w]); held = []; } else if (HAIR.has(w)) { if (held.length) give('hair'); } else if (HAT.has(w)) give('hat'); else if (BODY.has(w)) give('body');
    else if (THINGS.has(w)) give(w); else if (w in ALONE) { put(ALONE[w], true); held = []; } else if (w in AGE) put('age', AGE[w]);
    else if (!OF_NO_WEIGHT.has(w)) { if (held.length && !(w === 'and' && COLOURS.has(hue(words[i + 1] ?? '')))) give('body'); if (w in SEX) sex ??= SEX[w]; }
  });
  if (held.length) give('body'); return { sex, is };
}
// How many things two descriptions say alike, or -1 where they cannot be of one person.
function alike(a, b) {
  if (a.sex && b.sex && a.sex !== b.sex) return -1; let n = 0;
  for (const [k, v] of a.is) { const w = b.is.get(k); if (w === undefined) continue; if (v === true || w === true || v === w) n += v === w && k !== 'age' ? 1 : 0.5; else return -1; }
  return n;
}

// Whether two descriptions are of one person: 'one' where one says nothing the other does not and three things are alike,
// 'perhaps' where two are and nothing speaks against it, else null.
export function likeEachOther(a, b) {
  const [x, y] = [traits(a), traits(b)]; const n = alike(x, y); const sub = (p, q) => [...p.is.keys()].every((k) => q.is.has(k)); return n >= 3 && (sub(x, y) || sub(y, x)) ? 'one' : n >= 2 ? 'perhaps' : null;
}

// The text with everybody it describes under their key, where the description fits one of them alone. people: [{ key, looks, near }]:
// of whom is not near, more than one thing has to be alike, for clothes change from day to day.
export function tieDescribed(text, people) {
  const all = people.filter((p) => p.looks).map((p) => ({ key: p.key.toUpperCase(), near: p.near !== false, ...traits(p.looks) })); if (!text || !all.length) return text;
  const words = [...text.matchAll(/\p{L}[\p{L}\p{N}]*|[^\s\p{L}]/gu)].map((m) => ({ w: m[0].toLowerCase(), at: m.index, end: m.index + m[0].length })); const cuts = [];
  // Where somebody begins to be described: "the" and up to somebody, with nothing but how they look between.
  const begins = (i) => { if (words[i]?.w !== 'the') return -1; let j = i + 1; while (j < i + 9 && words[j] && (looks(words[j].w) || words[j].w === '-' || (words[j].w === 'and' && j > i + 1))) j++; return SOMEONE.has(words[j]?.w) ? j : -1; };
  for (let i = 0; i < words.length; i++) {
    const someone = begins(i); if (someone < 0) continue; let last = someone; let j = someone + 1;
    if (['with', 'in', 'wearing'].includes(words[j]?.w)) for (; j < words.length; j++) { const { w } = words[j]; if (looks(w)) last = j; else if (!(BETWEEN.has(w) || w === '-') || begins(j) >= 0) break; }
    const said = traits(text.slice(words[i].at, words[last].end)); if (!said.is.size) continue; const fits = all.map((p) => ({ p, n: alike(said, p) })).filter((x) => x.n >= (x.p.near ? 1 : 2)).sort((a, b) => b.n - a.n);
    // One thing alike is enough only where nothing else is said of them that the list does not know: a stranger in white is not the friend in white.
    const [one, next] = fits; if (!one || (next && next.n > one.n - 1) || (one.n < 2 && said.sex && !one.p.sex)) continue; cuts.push([words[i].at, words[last].end, one.p.key]); i = last;
  }
  return cuts.reduceRight((t, [a, b, key]) => t.slice(0, a) + key + t.slice(b), text);
}
