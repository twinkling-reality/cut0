// Made-up people who look at the cuts of a made-up film and say what they want: each with ways of their own, some of them against
// each other or given up on the way, and with much else that is said of one shot and means nothing beyond it. Nobody of them
// is anybody. For scripts/learns-eval.mjs and the tests of what cut0 learns.
import { extractorActor } from '../src/store.mjs';
import { clipId, listFilm } from './list-film.mjs';

// Chance that is the same at every run.
export function dice(seed) {
  let s = (seed * 2654435761) >>> 0 || 1;
  const next = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  for (let i = 0; i < 8; i++) next();
  return { next, one: (l) => l[Math.floor(next() * l.length)], of: (p) => next() < p, normal: () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next()) };
}

// How each way is said. A: what the numbers were tuned on. B: what was kept aside, in other words. C: written after
// B was measured once and what went wrong with it was seen, and before anything was changed for it.
const SAID = {
  A: {
    'long more': ['longer please', 'too short', 'hold this a bit longer', 'this goes by too fast', 'can we stay on this longer?', 'needs more time here', 'cut away too soon'],
    'long less': ['too long', 'shorter', 'this drags', 'trim this a bit', 'cut this down', 'way too long here'],
    'loud less': ['the music is too loud', 'music quieter here', 'turn the music down', 'the song is a bit loud'],
    'loud more': ['louder music here', 'turn the music up', 'the song is too quiet'],
    'in less': ['take this out', 'remove this shot', "I don't need this", 'cut this'],
    'in more': ['keep this', 'I want to keep this one'],
    'bright more': ['too dark', 'brighter please'], 'bright less': ['too bright'], 'fast less': ['too fast', 'slow this down'], 'fast more': ['speed this up'], 'close less': ['too close'], 'close more': ['zoom in a bit'],
  },
  B: {
    'long more': ['let it breathe', 'I wanted to see more of that, it is gone too quickly', 'give this another second', 'a little longer here', 'linger here', 'not long enough'],
    'long less': ['goes on forever', 'half of this is enough', 'tighten this', 'that takes forever', 'a second less here', 'cut it short'],
    'loud less': ['bring the song down', "I can't hear them over the music, too loud", 'softer music', 'lower the music'],
    'loud more': ['bring up the song', 'the music could be louder', 'song up a bit'],
    'in less': ['get rid of this', 'lose this one', 'this can go', 'leave this out'],
    'in more': ['keep that one', 'keep this please'],
    'bright more': ['make it lighter, too dark', 'not bright enough'], 'bright less': ['darker'], 'fast less': ['slower', 'rushed'], 'fast more': ['too slow'], 'close less': ['wider please'], 'close more': ['closer'],
  },
  C: {
    'long more': ['I was hoping for a bit more of this', 'over before I noticed it, longer', 'stay here longer, I like the light', 'this could last longer', 'why is this so short? too short', 'more time on this one please'],
    'long less': ['I got bored here, shorten it', 'this one is too long for me', 'my sister said this takes too long', 'you can halve this, too long', 'shorter, we know it by now'],
    'loud less': ['my ears, music down please', 'the music covers everything, quieter', 'song too loud again', 'the music is too loud for this street'],
    'loud more': ['I barely hear the song, louder', 'music louder, it is the party', 'turn up the song here'],
    'in less': ['please delete this one', 'I look terrible, take it out', 'we have seen this already, drop it', 'not this one, remove it'],
    'in more': ['do not lose this one', 'this one stays', 'keep it, my mother loves it'],
    'bright more': ['I can hardly see them, too dark', 'more light on this', 'too dark, was the lamp broken?'], 'bright less': ['the sky is too bright', 'too bright'], 'fast less': ['slow it down a little', 'this runs too fast'], 'fast more': ['play this faster', 'speed it up'], 'close less': ['too close for me', 'too close, show the room'], 'close more': ['come closer here', 'closer to her'],
  },
};
// What says nothing of which way: a feeling, a question, praise.
const TALK = ['love this', 'haha', 'who is that?', 'where was this again?', 'hmm not sure about this', 'nice', 'is this from the second day?', 'this is my favourite', 'the cut here feels odd', 'ok', 'better than last time', 'what if we start with the boat', 'beautiful', 'something is off here'];

// Whose way: `on` says which shots, by what is seen in them. want: how long they like it. from, to: the cuts between which it holds.
const face = (c) => c.face; const nobody = (c) => !c.people; const talks = (c) => c.speech; const photo = (c) => c.photo; const all = () => true;
export const PEOPLE = [
  { name: 'longer looks at faces', said: 'A', ways: [{ axis: 'long', dir: 1, sign: 'face', on: face, want: 2.6 }] },
  { name: 'everything shorter', said: 'A', ways: [{ axis: 'long', dir: -1, sign: null, on: all, want: 2.2 }] },
  { name: 'the music down', said: 'A', ways: [{ axis: 'loud', dir: -1, sign: null, on: all, want: -17 }] },
  { name: 'faces longer, then all shorter', said: 'A', ways: [{ axis: 'long', dir: 1, sign: 'face', on: face, want: 2.6, to: 5 }, { axis: 'long', dir: -1, sign: null, on: all, want: 2.2, from: 5 }] },
  { name: 'nothing without people', said: 'A', ways: [{ axis: 'in', dir: -1, sign: 'people:not', on: nobody }] },
  { name: 'one thing here, one there', said: 'A', ways: [], noise: 3 },
  { name: 'longer where somebody speaks, music down', said: 'A', ways: [{ axis: 'long', dir: 1, sign: 'speech', on: talks, want: 3 }, { axis: 'loud', dir: -1, sign: null, on: all, want: -17 }] },
  { name: 'faces longer, and often not', said: 'A', ways: [{ axis: 'long', dir: 1, sign: 'face', on: face, want: 2.6 }], not: 0.25, noise: 2 },
  { name: 'kept aside: places shorter', said: 'B', aside: true, ways: [{ axis: 'long', dir: -1, sign: 'people:not', on: nobody, want: 1.8 }] },
  { name: 'kept aside: talks much, means nothing', said: 'B', aside: true, ways: [], noise: 5, talk: 3 },
  { name: 'kept aside: photos longer', said: 'B', aside: true, ways: [{ axis: 'long', dir: 1, sign: 'photo', on: photo, want: 3 }] },
  { name: 'kept aside: music up, then down', said: 'B', aside: true, ways: [{ axis: 'loud', dir: 1, sign: null, on: all, want: -12, to: 5 }, { axis: 'loud', dir: -1, sign: null, on: all, want: -17, from: 5 }] },
  { name: 'kept aside: all longer, faces shorter', said: 'B', aside: true, ways: [{ axis: 'long', dir: -1, sign: 'face', on: face, want: 1.8 }, { axis: 'long', dir: 1, sign: 'face:not', on: (c) => !c.face, want: 2.6 }] },
  { name: 'kept aside: no dogs', said: 'B', aside: true, ways: [{ axis: 'in', dir: -1, sign: 'seen dog', on: (c) => c.labels.includes('dog') }] },
  { name: 'fresh: shorter where nobody speaks', said: 'C', fresh: true, ways: [{ axis: 'long', dir: -1, sign: 'speech:not', on: (c) => !c.speech, want: 2 }] },
  { name: 'fresh: brighter everywhere', said: 'C', fresh: true, ways: [{ axis: 'bright', dir: 1, sign: null, on: all, want: 0 }] },
  { name: 'fresh: photos shorter', said: 'C', fresh: true, photos: true, ways: [{ axis: 'long', dir: -1, sign: 'photo', on: photo, want: 1.4 }], noise: 2 },
  { name: 'fresh: talks much, means nothing', said: 'C', fresh: true, ways: [], noise: 4, talk: 3 },
  { name: 'fresh: food longer, then all shorter', said: 'C', fresh: true, ways: [{ axis: 'long', dir: 1, sign: 'seen food', on: (c) => c.labels.includes('food'), want: 3, to: 5 }, { axis: 'long', dir: -1, sign: null, on: all, want: 2.2, from: 5 }] },
  { name: 'fresh: faces longer, no cars', said: 'C', fresh: true, ways: [{ axis: 'long', dir: 1, sign: 'face', on: face, want: 2.6 }, { axis: 'in', dir: -1, sign: 'seen car', on: (c) => c.labels.includes('car') }], noise: 2 },
];

const PARTS = ['Lake', 'Car', 'Evening', 'Last day'];
const THINGS = ['water', 'dog', 'tree', 'car', 'food', 'sky'];
const LETTERS = Array.from({ length: 60 }, (_, i) => String.fromCodePoint(0x4e00 + i)); // letters that are not small or capital

// How long a shot is once it was made longer or shorter.
const changed = (long, more) => Math.round(Math.max(0.5, more ? long * 1.6 + 0.4 : long * 0.55) * 24) / 24;
// One reading of a timeline of a Final Cut library, as the connector writes it (fcp/connector.mjs): shots: [[the id of a clip, from, to]].
export function readTimeline(film, name, shots, saved = new Date().toISOString(), more = {}) {
  const fcp = extractorActor('fcp-library', 'test', '1'); const id = `a${Buffer.from(name).toString('hex').padStart(16, '0').slice(-16)}`;
  if (!film.store.getAsset(id)) film.store.recordAsset(fcp, film.project, { id, path: `fcp://library/made/project/${name}`, type: 'sequence', probe: { duration: 60, rate: '24' } });
  let at = 0;
  film.store.observe(film.store.startRun(fcp, film.project, { asset: id, params: { library: 'made' } }), [
    { name: 'fcp.sequence', about: { asset: id, in: null, out: null }, value: { project: name, frame_duration: '1/24', fps: 24, duration: 60, saved }, ...more },
    ...shots.map(([clip, a, b], i) => { const [ref, on] = [`cut0://range/${clip}/${a}-${b}`, at]; at += b - a; return { name: 'fcp.placement', about: { asset: id, in: String(on), out: String(at) }, value: { item: `i${i}`, kind: 'clip', lane: 0, connected_to: null, files: [ref], sources: [ref] } }; }),
  ]);
  return id;
}

// One person and the cuts they were sent: a film of its own, in `store` or in one it makes. each(k): called when the cut k is sent and before
// they say anything. t: { after } for the store. Returns { film, truth }: truth, by the id of a note, the way it came from, or null. hand: what is of the
// length of a shot or throws one out they do in Final Cut and never say. fuss: how many other shots of each cut they make longer or shorter there, to no end.
export function history(t, person, { seed = 1, cuts = 10, project = 'made', each = () => {}, shots: many = 26, hand = false, fuss = 0, root, store } = {}) {
  const d = dice(seed * 97 + person.name.length * 13);
  const words = SAID[person.said];
  const film = listFilm(t, { name: 'learns', project, clips: LETTERS.join(''), ...(root ? { root } : {}), ...(store ? { store } : {}) });
  const vision = extractorActor('vision', 'apple', 'test');
  const clips = new Map(LETTERS.map((letter) => {
    const f = d.of(0.35); const people = f || d.of(0.25);
    const c = { letter, id: clipId(letter), face: f, people, speech: f ? d.of(0.45) : d.of(0.12), photo: d.of(0.12), labels: THINGS.filter(() => d.of(0.15)) };
    film.store.observe(film.store.startRun(vision, project, { asset: c.id }), [
      { name: 'vision.frames', about: { asset: c.id }, value: { frames: Array.from({ length: 60 }, (_, s) => ({ t: s, labels: c.labels.map((l) => [l, 0.8]), people: people ? 1 : 0, faces: f ? 1 : 0, aesthetics: 0.1 })) } },
    ]);
    film.store.observe(film.store.startRun(extractorActor('speech', 'apple', 'test'), project, { asset: c.id }), c.speech ? [{ name: 'speech.text', about: { asset: c.id, in: 0, out: 60 }, class: 'P', value: { text: 'made up' } }] : [{ name: 'sound.windows', about: { asset: c.id }, value: { windows: [] } }]);
    // Only for people who came later: those before were measured in films that never say which clip is a photo.
    if (person.photos && c.photo) film.store.db.prepare("UPDATE assets SET type = 'image' WHERE id = ?").run(c.id);
    return [letter, c];
  }));
  const some = () => Math.round(Math.min(7, Math.max(0.7, Math.exp(0.75 + 0.5 * d.normal()))) * 24) / 24;
  const fresh = (used) => { const free = LETTERS.filter((l) => !used.has(l)); const c = d.one(free.length ? free : LETTERS); const from = Math.floor(d.next() * 40); return { c, from, long: some() }; };
  let parts = PARTS.map((name) => ({ name, db: -10 - Math.round(d.next() * 10), shots: [] }));
  for (let i = 0; i < many; i++) parts[Math.floor((i * PARTS.length) / many)].shots.push(fresh(new Set(parts.flatMap((p) => p.shots.map((s) => s.c)))));
  const truth = new Map(); const at0 = Date.UTC(2026, 0, 1); const day = 86400000;
  for (let k = 0; k < cuts; k++) {
    const cut = `v${k + 1}`;
    film.send(cut, Object.fromEntries(parts.map((p) => { const long = p.shots.reduce((n, s) => n + s.long, 0); return [p.name, { shots: p.shots.map((s) => [s.c, s.from, Math.round((s.from + s.long) * 24) / 24]), sounds: [[`song-${p.name.length}.wav`, 0, 0, Math.floor(long * 24) / 24, { level_db: p.db, role: 'music' }]] }]; })), null, { date: new Date(at0 + k * day).toISOString() });
    each(k, film);
    // What they say of it.
    const says = []; let at = 0;
    const places = parts.flatMap((p) => p.shots.map((s) => { const x = { p, s, c: clips.get(s.c), t: at + s.long / 2 }; at += s.long; return x; }));
    const say = (x, key, way) => { if (!says.some((y) => y.x.s === x.s) && says.length < 9) says.push({ x, key, way }); };
    for (const w of person.ways) {
      if (k < (w.from ?? 0) || k >= (w.to ?? 99)) continue;
      const wrong = places.filter((x) => w.on(x.c) && (w.axis === 'in' || w.axis === 'bright' || (w.axis === 'long' ? w.dir * (w.want - x.s.long) > 0.3 : w.dir * (w.want - x.p.db) > 1)));
      const seen = new Set(); let n = 0;
      for (const x of wrong.sort(() => d.next() - 0.5)) {
        if (n >= 3 || (w.axis === 'loud' && seen.has(x.p))) continue;
        if (!d.of(w.axis === 'loud' ? 0.6 : 0.45)) continue;
        seen.add(x.p); n++;
        say(x, `${w.axis} ${w.dir > 0 ? 'more' : 'less'}`, w);
      }
      if (person.not && d.of(person.not * 2)) { const x = d.one(places.filter((y) => w.on(y.c))); if (x) say(x, `${w.axis} ${w.dir > 0 ? 'less' : 'more'}`, null); }
    }
    for (let n = 0; n < (person.noise ?? 1); n++) if (d.of(0.8)) say(d.one(places), d.one(Object.keys(words)), null);
    for (let n = 0; n < (person.talk ?? 1); n++) says.push({ x: d.one(places), talk: d.one(TALK) });
    const chat = says.sort((a, b) => a.x.t - b.x.t).map((y) => ({ ...y, text: y.talk ?? d.one(words[y.key]) }));
    const said_at = (i) => new Date(at0 + k * day + 3600000 + i * 60000).toISOString();
    if (hand) {
      const did = new Map(chat.filter((y) => /^long|^in less/.test(y.key ?? '')).map((y) => [y.x.s, y]));
      for (const x of places.filter((y) => !did.has(y.s)).sort(() => d.next() - 0.5).slice(0, fuss)) did.set(x.s, { x, key: d.of(0.5) ? 'long more' : 'long less', way: null });
      const now = places.map((x) => { const y = did.get(x.s); return { s: x.s, y, long: y?.key.startsWith('long') ? changed(x.s.long, y.key.endsWith('more')) : y ? 0 : x.s.long }; });
      const time = new Date(at0 + k * day + 7200000).toISOString(); const list = (l) => l.map(({ s, long }) => [clips.get(s.c).id, s.from, Math.round((s.from + long) * 24) / 24]);
      const id = readTimeline(film, cut, list(now.map((x) => ({ ...x, long: x.s.long }))), time); readTimeline(film, cut, list(now.filter((x) => x.long)), time);
      let left = 0; for (const [i, x] of now.entries()) { if (x.long) left++; if (x.y) truth.set(`${id}/${x.long ? left : -(i + 1)}`, x.y.way ? { axis: x.y.way.axis, dir: x.y.way.dir, sign: x.y.way.sign } : null); }
    }
    for (const [i, y] of chat.entries()) {
      if (hand && /^long|^in less/.test(y.key ?? '')) continue;
      const r = film.relay({ text: y.text, verdict: y.key === 'in more' ? 'yes' : y.key === 'in less' ? 'no' : 'note', t: Math.round(y.x.t * 100) / 100, version: cut, said_at: said_at(i) });
      truth.set(r.items[0].id, y.way ? { axis: y.way.axis, dir: y.way.dir, sign: y.way.sign } : null);
    }
    // The next cut: what they said is done, and something else is another too, as an agent does.
    for (const y of chat) {
      if (y.talk) continue; const { s, p } = y.x; const [axis, dir] = y.key.split(' ');
      if (axis === 'long') s.long = changed(s.long, dir === 'more');
      if (axis === 'loud') p.db += dir === 'more' ? 4 : -4;
      if (axis === 'in' && dir === 'less') s.gone = true;
    }
    const used = new Set(parts.flatMap((p) => p.shots.map((s) => s.c)));
    parts = parts.map((p) => ({ ...p, db: d.of(0.25) ? -10 - Math.round(d.next() * 10) : p.db, shots: p.shots.flatMap((s) => (s.gone || d.of(0.15) ? (d.of(0.9) ? [fresh(used)] : []) : d.of(0.1) ? [{ ...s, long: some() }] : [{ ...s }])).concat(d.of(0.4) ? [fresh(used)] : []) }));
    for (const p of parts) if (!p.shots.length) p.shots.push(fresh(used));
  }
  return { film, truth };
}
// Whether a way cut0 found is one the person has at the cut `k`: 'theirs', 'wider' than theirs, or 'none' of theirs.
export function isTheirs(person, way, k) {
  const sign = way.sign && `${way.sign.word ? 'word ' : ''}${way.sign.key}${way.sign.is ? '' : ':not'}`;
  const mine = person.ways.filter((w) => k >= (w.from ?? 0) && k < (w.to ?? 99) && w.axis === way.axis && w.dir === way.dir);
  if (mine.some((w) => (w.sign ?? null) === (sign ?? null) || (w.sign === 'people:not' && sign === 'face:not') || (w.sign === 'face' && sign === 'people'))) return 'theirs';
  if (mine.some((w) => w.sign === null)) return 'narrower';
  return mine.some((w) => w.sign !== null && !sign) ? 'wider' : 'none';
}
