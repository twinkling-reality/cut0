// Made-up people for the tests of who is in the footage: faces as the two face readers of cut0 give them
// (a list of numbers for each face), drawn so that one person is never read the same twice, and the count
// by hand of where each of them is. Nobody in here is a person, and no number was read from a picture.
//
// What makes a face hard: the light and the angle of a clip (look), the head turning away (turned, which
// makes two people more alike, as two profiles are), the noise of one reading, and how alike two people
// are to begin with (alike, as two sisters are).
export function dice(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const bell = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
  return { next, bell, between: (lo, hi) => lo + (hi - lo) * next(), whole: (lo, hi) => Math.floor(lo + (hi - lo + 1) * next()), one: (list) => list[Math.floor(next() * list.length)] };
}

const unit = (v) => { const n = Math.hypot(...v); return v.map((x) => x / n); };
const arrow = (r, dims) => unit(Array.from({ length: dims }, r.bell));
const mix = (...parts) => { const out = new Array(parts[0][1].length).fill(0); for (const [w, v] of parts) for (let i = 0; i < out.length; i++) out[i] += w * v[i]; return unit(out); };

// The faces of a made-up shoot. how: { people, clips, dims, look, noise, turned, alike, missed }.
// Gives { clips: [{ id, duration, frames: [{ t, faces: [{ print, box, who }] }], truth: Map who -> [[from, to]] }] }.
export function madeShoot(seed, { people = 8, clips = 40, dims = 512, look = 0.75, noise = 0.8, turned = 0.35, alike = 0, missed = 0.1, step = 1 } = {}) {
  const r = dice(seed);
  const profile = arrow(r, dims);
  const family = arrow(r, dims);
  // alike: the cosine between two of them before anything else is added.
  const faces = Array.from({ length: people }, () => mix([Math.sqrt(1 - alike), arrow(r, dims)], [Math.sqrt(alike), family]));
  const out = [];
  for (let c = 0; c < clips; c++) {
    const duration = r.whole(4, 24);
    // A few are in most of the clips, the rest now and then.
    const cast = [...new Set(Array.from({ length: r.whole(1, 3) }, () => Math.min(people - 1, Math.floor(people * r.next() ** 1.6))))];
    const id = `a${(seed * 1000 + c).toString(16).padStart(16, '0')}`;
    const truth = new Map();
    const at = new Map();
    cast.forEach((who, k) => {
      const from = r.next() < 0.5 ? 0 : r.whole(0, Math.max(0, duration - 4));
      const to = r.next() < 0.5 ? duration : Math.min(duration, from + r.whole(3, duration));
      truth.set(who, [[from, to]]);
      at.set(who, { look: arrow(r, dims), x: 0.1 + k * 0.28, size: r.between(0.12, 0.35), away: r.next() < turned });
    });
    const frames = [];
    for (let t = step / 2; t < duration; t += step) {
      const list = [];
      for (const [who, spans] of truth) {
        if (!spans.some(([a, b]) => t >= a && t < b) || r.next() < missed) continue;
        const l = at.get(who);
        const side = l.away ? r.between(0.5, 1) : r.next() < 0.15 ? r.between(0.3, 0.8) : 0;
        list.push({ who, print: mix([1, faces[who]], [look, l.look], [noise, arrow(r, dims)], [side, profile]).map((x) => Math.round(x * 1e6) / 1e6), box: [l.x + r.between(-0.02, 0.02), 0.2, l.size * 0.6, l.size].map((x) => Math.round(x * 1e4) / 1e4), capture_quality: Math.round((1 - 0.6 * side) * 1000) / 1000, det_score: 0.9 });
      }
      if (list.length) frames.push({ t, faces: list });
    }
    out.push({ id, duration, frames, truth });
  }
  return { clips: out, people };
}

// A long shoot among strangers: a few people who come back over many clips, and around them many who are there
// once or twice, most of them small and for a look or two, a few who are spoken with. One of the people stands at
// a mirror in some clips, so that they are twice in a picture. The smaller a face, the less its numbers say.
// who is a number for one of the people, and "s12" for a stranger. days: so many days it was taken on; vendors: so
// many who are there on one of them alone, in six clips of it ("v0").
export function madeCrowd(seed, { people = 6, clips = 300, strangers = 150, mirrors = 4, vendors = 0, days = 0, dims = 512, look = 0.8, noise = 0.8, turned = 0.35, turn = [0.5, 1], alike = 0.35, missed = 0.1 } = {}) {
  const r = dice(seed + 70);
  const profile = arrow(r, dims);
  const family = arrow(r, dims);
  const someone = () => mix([Math.sqrt(1 - alike), arrow(r, dims)], [Math.sqrt(alike), family]);
  const faces = new Map([...Array.from({ length: people }, (_, i) => [i, someone()]), ...Array.from({ length: strangers }, (_, i) => [`s${i}`, someone()])]);
  const passing = Array.from({ length: clips }, () => []);
  for (let i = 0; i < strangers; i++) {
    const known = i % 15 === 0; // spoken with
    for (let n = r.next() < 0.2 ? 2 : 1; n; n--) passing[r.whole(0, clips - 1)].push({ who: `s${i}`, size: known ? r.between(0.14, 0.25) : r.between(0.05, 0.13), looks: known ? r.whole(4, 9) : r.whole(1, 3) });
  }
  for (let i = 0; i < vendors; i++) {
    faces.set(`v${i}`, someone());
    const first = Math.ceil(((i + 1) * clips) / days);
    for (let c = first; c < first + 6; c++) passing[c].push({ who: `v${i}`, size: r.between(0.14, 0.25), looks: r.whole(3, 6) });
  }
  let left = mirrors;
  const out = passing.map((others, c) => {
    const duration = r.whole(4, 16);
    const at = [];
    const truth = new Map();
    const put = (who, size, from, to, x) => { at.push({ who, size, from, to, x, look: arrow(r, dims), away: r.next() < turned }); truth.set(who, [...(truth.get(who) ?? []), [from, to]]); };
    for (let k = 0; k < people; k++) {
      if (r.next() >= 0.16 / (1 + 0.35 * k)) continue;
      const from = r.next() < 0.5 ? 0 : r.whole(0, Math.max(0, duration - 4));
      put(k, r.between(0.12, 0.35), from, Math.min(duration, from + r.whole(3, duration)), 0.05 + 0.1 * k);
    }
    const seen = at.find((x) => x.who === 0);
    if (seen && left) { left--; at.push({ ...seen, x: 0.9, size: seen.size * 0.8 }); }
    others.forEach(({ who, size, looks }, k) => { const from = r.whole(0, Math.max(0, duration - looks)); put(who, size, from, Math.min(duration, from + looks), 0.02 + 0.06 * k); });
    const frames = [];
    for (let t = 0.5; t < duration; t++) {
      const list = at.filter((x) => t >= x.from && t < x.to && r.next() >= missed).map((l) => {
        const side = l.away ? r.between(...turn) : 0;
        const dim = noise * Math.max(1, 0.16 / l.size);
        return { who: l.who, print: mix([1, faces.get(l.who)], [look, l.look], [dim, arrow(r, dims)], [side, profile]).map((x) => Math.round(x * 1e6) / 1e6), box: [l.x + r.between(-0.01, 0.01), l.size < 0.14 ? 0.1 : 0.4, l.size * 0.6, l.size].map((x) => Math.round(x * 1e4) / 1e4), capture_quality: Math.round((1 - 0.6 * side) * Math.min(1, l.size / 0.16) * 1000) / 1000, det_score: 0.9 };
      });
      if (list.length) frames.push({ t, faces: list });
    }
    return { id: `c${(seed * 1000 + c).toString(16).padStart(16, '0')}`, duration, frames, truth, ...(days ? { day: `2031-05-${String(1 + Math.floor((c * days) / clips)).padStart(2, '0')}` } : {}) };
  });
  return { clips: out, people, strangers };
}

// The same shoot as another face reader gives it: the same people at the same seconds, with numbers, a box and
// misses of its own.
export function readAgain(shoot, seed, { dims = 512, look = 0.75, noise = 0.8, turned = 0.35, missed = 0.1 } = {}) {
  const r = dice(seed + 900);
  const profile = arrow(r, dims);
  const faces = Array.from({ length: shoot.people }, () => arrow(r, dims));
  return { ...shoot, clips: shoot.clips.map((c) => {
    const at = new Map([...c.truth.keys()].map((who) => [who, { look: arrow(r, dims), away: r.next() < turned, dx: r.between(-0.02, 0.02) }]));
    const again = ({ who, box: [x, y, w, h] }) => {
      const l = at.get(who);
      return { who, print: mix([1, faces[who]], [look, l.look], [noise, arrow(r, dims)], [l.away ? r.between(0.5, 1) : 0, profile]).map((v) => Math.round(v * 1e6) / 1e6), box: [x + l.dx, y + r.between(-0.02, 0.02), w * 0.88, h * 1.12], capture_quality: 0.5 };
    };
    return { ...c, frames: c.frames.map((f) => ({ t: f.t, faces: f.faces.filter(() => r.next() >= missed).map(again) })).filter((f) => f.faces.length) };
  }) };
}

// How a grouping did against the truth. Of each person, the groups that hold a twentieth or more of their
// faces; of each group, the people who make a twentieth or more of it. seconds: for each person, how far
// the seconds of the group that is mostly theirs lie from the count by hand.
export function judge(shoot, groups, secondsOf) {
  const whoAt = new Map();
  for (const c of shoot.clips) for (const f of c.frames) for (const x of f.faces) whoAt.set(`${c.id}:${f.t}:${x.box}`, x.who);
  const total = new Map();
  for (const w of whoAt.values()) total.set(w, (total.get(w) ?? 0) + 1);
  const split = new Map();
  let mixed = 0;
  const best = new Map();
  for (const g of groups) {
    const n = new Map();
    for (const ap of g.appearances) { const w = whoAt.get(`${ap.asset}:${ap.t}:${ap.box}`); n.set(w, (n.get(w) ?? 0) + 1); }
    const size = g.appearances.length;
    if ([...n.values()].filter((x) => x >= 2 && x / size >= 0.05).length > 1) mixed++;
    for (const [w, x] of n) {
      if (x >= 2 && x / total.get(w) >= 0.05) split.set(w, (split.get(w) ?? 0) + 1);
      if (x / size > 0.5 && x > (best.get(w)?.x ?? 0)) best.set(w, { x, g });
    }
  }
  const off = [];
  for (const [w] of total) {
    const hand = shoot.clips.reduce((s, c) => s + (c.truth.get(w) ?? []).reduce((n, [a, b]) => n + b - a, 0), 0);
    off.push({ who: w, hand, said: best.has(w) ? secondsOf(best.get(w).g) : 0 });
  }
  return { people: total.size, groups: groups.length, as_two: [...split.values()].filter((n) => n > 1).length, as_one: mixed, off };
}

// ---------- a film of made-up clips, in a store of its own ----------

// A store with one film, "film", and what the tests say of it: clip adds a clip with what was seen at each
// look of it, do does an act of the owner, propose saves versions of ranges.
export function madeFilm(openStore, actors, file) {
  const store = openStore(file);
  store.createProject(actors.DAEMON, { id: 'film', title: 'Film' });
  const probe = actors.extractorActor('probe', 'ffprobe', '1');
  const vision = actors.extractorActor('vision', 'vision', '1');
  let n = 0;
  const made = {
    store,
    // folder: where the clip lies. looks: [[who, who], [], [who], ...], one look a second, each who a list of numbers (a face), or a
    // face with its own box. people: how many people each look says are there, where that is not its faces. day: when it was taken.
    clip(looks, { id = `a${(++n).toString(16).padStart(16, '0')}`, type = 'video', labels = null, people = null, step = 1, size = [1920, 1080], reader = 'vision.faces', folder = '/made', day = null } = {}) {
      const duration = looks.length * step;
      store.recordAsset(probe, 'film', { id, path: `${folder}/${id}.mov`, type, probe: { type, width: size[0], height: size[1], ...(type === 'video' ? { duration, rate: '30', fps: 30 } : {}) } });
      const t = (i) => (type === 'image' ? 0 : Math.round((i + 0.5) * step * 1000) / 1000);
      const face = (x, i) => (Array.isArray(x) ? { print: x, box: [0.1 + 0.3 * i, 0.2, 0.15, 0.2] } : x);
      const run = store.startRun(vision, 'film', { asset: id, params: { every_s: step } });
      store.observe(run, [
        { name: reader, value: { frames: looks.map((list, i) => ({ t: t(i), faces: list.map(face) })).filter((f) => f.faces.length) } },
        { name: 'vision.frames', value: { frames: looks.map((list, i) => ({ t: t(i), people: people ? people[i] : list.length, faces: list.length, labels: (labels?.[i] ?? []).map((l) => [l, 0.9]) })) } },
        ...(day ? [{ name: 'meta.taken', value: { time: `${day}T12:00:00Z`, day } }] : []),
      ]);
      return id;
    },
    // What is said in a clip: [[second, word], ...], one line of it.
    say(asset, words) {
      const run = store.startRun(vision, 'film', { asset, params: {} });
      store.observe(run, [{ name: 'speech.text', class: 'P', about: { asset, in: String(words[0][0]), out: String(words.at(-1)[0] + 0.5) }, value: { text: words.map((w) => w[1]).join(' '), words: words.map(([at, w]) => [at, at + 0.4, w]) } }]);
    },
    // A version of a part: ranges [[clip, in, out], ...].
    version(label, ranges, { scene = 'One', more = {} } = {}) {
      return store.addBranch(actors.agentActor('lane-a'), 'film', { scene, label, why: 'a try', ranges: ranges.map(([asset, a, b]) => ({ asset, in: a, out: b })), ...more }).id;
    },
    // The same from a file that lists its shots, cut or not yet: what cut0 reads of it.
    list(branch, shots, { fps = 30, id = `v-${branch}` } = {}) {
      const run = store.startRun(actors.extractorActor('work-folder', 'cut0', '1'), 'film', { params: {} });
      store.observe(run, [{ name: 'work_folder.version', class: 'N', value: { id, branch, hash: JSON.stringify(shots), fps, shots } }]);
    },
    do(op, input = {}) {
      const b = store.ownerBegin([{ op, project: 'film', ...input }], null);
      return store.ownerFinish({ challenge: b.challenge, events: b.events });
    },
  };
  made.do('setting', { name: 'vision.faces', value: true });
  return made;
}
