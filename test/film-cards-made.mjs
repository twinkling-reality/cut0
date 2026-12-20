// Made-up films for the Film page's cards (test/film-cards-*.test.mjs and the pictures of them): as many
// parts as asked, each with as many versions as asked, with painted landscapes for pictures. Every name, word
// and day is made up.

const HOUR = 3600e3;
const by = { lane: 'lane-story', role: 'story', name: 'Story', mark: null };
// [name, seconds, the picture's scene, what the version in the film does, why it was made]
const PARTS = [
  ['Dawn', 24, 'dawn', 'Open on the empty bay before anybody is up', 'The place comes before the people, so the first face means something.'],
  ['Ferry', 48, 'ferry', 'Cross on the morning ferry', 'The crossing is the first time they are all together.'],
  ['Valley', 80, 'valley', 'Walk down into the valley in the rain', 'The rain makes the green read as earned.'],
  ['The long drive north', 72, 'road', 'Drive north with the radio on', 'The radio song carries the long stretch.'],
  ['Harbour', 46, 'harbour', 'Boats tied up, nobody on the water', 'Calm before the noise of the market.'],
  ['Low tide', 31, 'tide', 'The walk out over the sand', 'A breath after the harbour, with no words in it.'],
  ['Market', 95, 'market', 'From stall to stall without stopping', 'The fastest part of the film, so the rain after it feels like a stop.'],
  ['Rain', 38, 'rain', 'The wait under the tin roof', 'Nobody speaks, and it is the part people remember.'],
  ['Ridge', 64, 'ridge', 'The climb, and the view only at the end', 'The view is held back until they have walked for it.'],
  ['Home', 52, 'coast', 'Down the coast in the last light', 'It ends where it began, from the other side.'],
];
// What the other versions do, and why, newest first; used round and round.
const OTHERS = [
  ['Starts two shots earlier, on the hands', 'The hands say who this is about before we see a face.'],
  ['Holds the last shot until the sound is gone', 'The cut came before the thought was finished.'],
  ['No music until somebody speaks', 'The song was telling people what to feel.'],
  ['Cut to the beat of the song', 'Tried it because the part felt slow.'],
  ['Opens on the widest shot of the day', 'To see where we are at once.'],
  ['Half as long, the walk left out', 'To find out whether the walk is missed.'],
  ['The same shots in the order they happened', 'To compare with the order by idea.'],
  ['Only faces, no places', 'A test of how little the place is needed.'],
];
const LONG = [
  ['Starts on the empty road long before anybody is in the picture, and lets the engine be heard well before the car is seen', 'The road is the story here, and it has to be there before they are, or the arrival means nothing to anybody.'],
  ['Cut to the beat', null],
  ['Holds the last wide until the sound of the water is all that is left of it, then goes straight to the faces at the table', 'One breath before the talk.'],
  ['No music', 'The song told people what to feel.'],
];
const MORE = ['Night drive', 'Bakery', 'Bridge', 'Old town', 'Swim', 'Campfire', 'Fog', 'Museum', 'Station', 'Birthday', 'Storm', 'Lighthouse', 'Orchard', 'Last bus'];

// `counts`: how many versions each part has, the one in the film among them, in the parts' order (the rest
// have one). `upright`: a film taller than wide. `words: false`: versions whose makers said nothing.
// `long`: what it does in up to 120 letters, some of it missing, some the same for two that follow one another;
// `late`: stills that are still being made the first two times they are asked for, and one in seven that never is.
// `shots`: how many each version has.
// `plays`: every part and version has the one made movie (serveReal's `clip`).
// `also`: what else the story says of a version, by its id.
export function cardsFilm({ n = 10, counts = [3, 1, 5, 2, 12, 1, 4, 2, 3, 1], upright = false, words = true, long = false, late = false, shots = 12, plays = false, also = {}, now = Date.now() } = {}) {
  let t = 0;
  const paint = {};
  const day = (hours) => new Date(now - hours * HOUR).toISOString();
  const shape = upright ? [270, 480] : [480, 270];
  const children = Array.from({ length: n }, (_, i) => {
    const [first, s, scene, does, why] = PARTS[i % PARTS.length];
    const name = i < PARTS.length ? first : MORE[(i - PARTS.length) % MORE.length];
    const id = `p${i + 1}`;
    const many = counts[i] ?? 1;
    const asset = `a${String(i + 1).padStart(16, '0')}`;
    paint[asset] = [scene, i + 1, ...shape];
    const options = Array.from({ length: many }, (_, k) => {
      // k 0 is the one in the film: the newest but two, where there are as many.
      const number = k === 0 ? Math.max(1, many - 2) : many - k + 1 > Math.max(1, many - 2) ? many - k + 1 : many - k;
      const vid = `${id}-v${number}`;
      paint[vid] = late && k % 7 === 4 ? null : [scene, i * 31 + number * 7, ...shape];
      let [d, w] = k === 0 ? [does, why] : OTHERS[(k - 1 + i) % OTHERS.length];
      if (long && k) [d, w] = k % 5 === 3 ? [null, null] : LONG[Math.floor(k / 2) % LONG.length];
      const at = day((many - number) * 19 + 5);
      return { id: vid, label: `${name} v${number}`, direction: words ? d : null, by, branch: vid, parent: null, side: { branch: vid }, duration_s: s, steps: [], state: 'done', current: k === 0, status: 'open',
        date: at.slice(0, 10), time: at, reasons: words ? { why: w } : {}, preview: { request: { project: 'film', recipe: 'range', of: { branch: vid } }, id: `pv-${vid}`, status: 'ready', url: plays ? '/media/fixture/clip.mp4' : null }, ...also[vid] };
    });
    const p = { id, key: id, name, parent: 'film', depth: 1, film_in_s: t, film_out_s: t + s, duration_s: s, plays: { from: 'cut' },
      cut: { pieces: [{ kind: 'final-cut', sequence: 'a27e6b1d0c9f8a33', run: 'r1', in_s: 0, out_s: s, in: { item: 'i0', offset_s: 0 }, out: { item: `i${s}`, offset_s: 0 } }], duration_s: s, made: 'split' },
      choices: [{ id: `versions:${id}`, kind: 'versions', question: null, context: null, status: 'open', ruling: null, options }], threads: [], working: [], suggested: [], children: [], notes: [],
      preview: { request: { project: 'film', recipe: 'range', of: { asset, in: '0', out: '8' } }, id: `pv-${id}`, status: 'ready', url: plays ? '/media/fixture/clip.mp4' : null } };
    t += s;
    return p;
  });
  const story = { project: 'film', film: { id: 'film', key: 'film', name: 'Film', parent: null, depth: 0, film_in_s: 0, film_out_s: t, duration_s: t, plays: { from: 'scenes' }, cut: null, choices: [], threads: [], working: [], suggested: [], notes: [], preview: null, children },
    threads: [], proposals: [], earlier: [], working: [], unplaced: [], line: null };
  // What cut0 measures of each version against the one in the film (src/against.mjs), and the techniques it found.
  const same = { new: 0, gone: 0, moved: 0, trimmed: 0, same_pictures: false, sound: null, music: null };
  const against = (q) => {
    const p = children.find((c) => c.id === q.get('part'));
    const all = p?.choices[0].options ?? [];
    return { project: 'film', part: p?.id, in_film: all[0]?.id, film: { shots, duration_s: p?.duration_s }, versions: all.map((v, k) => ({ version: v.id, label: v.id, shots: shots - (k % 4), duration_s: v.duration_s - k * 3, picture: null,
      against: k ? { ...same, shots: -(k % 4) || 2, duration_s: -k * 3, gone: 2 } : null })) };
  };
  const METHODS = [['J-cut', 'Hold'], ['Match cut'], ['Cutting on the beat', 'Jump cut'], ['Sound bridge'], ['Long take', 'L-cut'], []];
  const explain = { project: { id: 'film' }, film: { premise: 'Four friends go up the coast and come back quieter.', arc: children.map((c, i) => ({ id: c.id, methods: METHODS[i % METHODS.length].map((label) => ({ label, measured: true })), open_notes: [] })) } };
  // What somebody said of one version, and the entry it became.
  const noted = children[2]?.choices[0].options[1];
  const learned = { entries: noted ? [{ id: 'l1', name: 'Cut after the word', line: 'A cut inside a word is heard as a fault.', note: { id: 'n1', words: 'You cut him off in the middle of a word', at: day(3), version: { id: noted.id, label: noted.label, part: 'p3' }, guess: false },
    wrong: { version: noted.id }, right: { version: children[2].choices[0].options[0].id }, see: 'sound', technique: null, you: [], agents: { rule: 'Cut after the word has ended', check: null, broke: [], held_since: null, said: 1 }, from_film: { id: 'film' } }] : [] };
  return { story, paint, late, answers: { '/api/board/shots/against': against, '/api/board/explain': explain, '/api/board/learned': learned, '/api/board/shots': () => ({ total_shots: shots, shots: [] }) } };
}

// The page answers every still asked with a painted landscape: sky, sun, hills, water or land, and one thing
// that belongs to the scene. `paint`: the scene, a number to vary it, and the size, by clip or version.
export const painted = (paint, late = false) => `(() => {
  const paint = ${JSON.stringify(paint)};
  const asked = {};
  const SKY = { dawn: ['#8fb0cc', '#f6d3b0', '#d98f6f'], ferry: ['#9fc0d6', '#e6eef2', '#5f8fa6'], valley: ['#b9cbd2', '#e3eae6', '#5d8a5a'], road: ['#6fa7d8', '#e8eef0', '#c2a56b'], harbour: ['#1d2a4a', '#5b5f86', '#141c33'], tide: ['#c9d6df', '#f1e6d6', '#c7b394'], market: ['#e9b96a', '#f4d9a8', '#9d4b32'], rain: ['#7f8c96', '#b4bdc3', '#4c5b5c'], ridge: ['#f0a36b', '#f8dcb4', '#5c5a78'], coast: ['#e58b5d', '#f6c791', '#3c5a78'] };
  const done = {};
  const draw = ([scene, seed, W, H]) => {
    const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
    let s = seed * 7919 + 13; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const [top, low, land] = SKY[scene]; const hz = H * (0.46 + r() * 0.14);
    const sky = g.createLinearGradient(0, 0, 0, hz); sky.addColorStop(0, top); sky.addColorStop(1, low); g.fillStyle = sky; g.fillRect(0, 0, W, H);
    const sx = W * (0.2 + r() * 0.6); const sy = hz - H * (0.06 + r() * 0.2);
    if (scene !== 'rain' && scene !== 'market') { const glow = g.createRadialGradient(sx, sy, 2, sx, sy, H * 0.5); glow.addColorStop(0, 'rgba(255,248,225,.95)'); glow.addColorStop(0.08, 'rgba(255,240,205,.75)'); glow.addColorStop(1, 'rgba(255,240,205,0)'); g.fillStyle = glow; g.fillRect(0, 0, W, H); }
    const ridge = (y, amp, colour) => { const a = r() * 9; const b = 1 + r() * 2; g.fillStyle = colour; g.beginPath(); g.moveTo(0, H); for (let x = 0; x <= W; x += 3) g.lineTo(x, y - amp * (0.5 + 0.5 * Math.sin(a + (x / W) * b * 5)) - amp * 0.25 * Math.sin(a * 3 + (x / W) * 23)); g.lineTo(W, H); g.fill(); };
    const mix = (hex, k) => { const n = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return 'rgb(' + n.map((v) => Math.round(v * k)).join(',') + ')'; };
    ridge(hz + 2, H * 0.2, mix(low, 0.86)); ridge(hz + H * 0.04, H * 0.13, mix(land, 1.08));
    const ground = g.createLinearGradient(0, hz, 0, H); ground.addColorStop(0, land); ground.addColorStop(1, mix(land, 0.62)); g.fillStyle = ground; g.fillRect(0, hz + H * 0.03, W, H);
    if (['dawn', 'ferry', 'harbour', 'tide', 'coast'].includes(scene)) for (let i = 0; i < 46; i++) { const y = hz + H * 0.05 + r() * (H - hz); g.fillStyle = 'rgba(255,246,228,' + (0.05 + r() * 0.2) + ')'; const w = W * (0.03 + r() * 0.12); g.fillRect(i % 2 ? sx + (r() - 0.5) * W * 0.25 - w / 2 : r() * W, y, w, 1.5); }
    const person = (x, y, h) => { g.fillStyle = 'rgba(28,30,38,.92)'; g.beginPath(); g.arc(x, y - h * 0.88, h * 0.11, 0, 7); g.fill(); g.beginPath(); g.moveTo(x - h * 0.15, y); g.quadraticCurveTo(x - h * 0.2, y - h * 0.75, x, y - h * 0.76); g.quadraticCurveTo(x + h * 0.2, y - h * 0.75, x + h * 0.15, y); g.fill(); };
    if (scene === 'ferry' || scene === 'harbour') for (let i = 0; i < (scene === 'ferry' ? 1 : 3); i++) { const x = W * (0.2 + i * 0.27 + r() * 0.1); const y = hz + H * (0.14 + r() * 0.1); const w = W * 0.2; g.fillStyle = scene === 'ferry' ? '#f3f1ea' : '#c9a36a'; g.beginPath(); g.moveTo(x, y); g.lineTo(x + w, y); g.lineTo(x + w * 0.86, y + H * 0.07); g.lineTo(x + w * 0.1, y + H * 0.07); g.fill(); g.fillRect(x + w * 0.3, y - H * 0.06, w * 0.35, H * 0.06); g.fillRect(x + w * 0.48, y - H * 0.2, 2, H * 0.16); }
    if (scene === 'road') { g.fillStyle = '#4a4d55'; g.beginPath(); g.moveTo(W * 0.49, hz + H * 0.03); g.lineTo(W * 0.52, hz + H * 0.03); g.lineTo(W * 0.86, H); g.lineTo(W * 0.2, H); g.fill(); g.strokeStyle = '#e9dfb9'; g.setLineDash([H * 0.05, H * 0.04]); g.lineWidth = 3; g.beginPath(); g.moveTo(W * 0.505, hz + H * 0.05); g.lineTo(W * 0.53, H); g.stroke(); g.setLineDash([]); }
    if (scene === 'market') for (let i = 0; i < 5; i++) { const x = i * W * 0.21 - 8; g.fillStyle = ['#c8452f', '#e7d7b0', '#2f6f7a'][Math.floor(r() * 3)]; g.beginPath(); g.moveTo(x, hz); g.lineTo(x + W * 0.2, hz); g.lineTo(x + W * 0.23, hz + H * 0.12); g.lineTo(x - W * 0.02, hz + H * 0.12); g.fill(); person(x + W * 0.1, H * 0.9, H * (0.28 + r() * 0.1)); }
    if (scene === 'rain') { g.strokeStyle = 'rgba(235,242,246,.35)'; g.lineWidth = 1; for (let i = 0; i < 130; i++) { const x = r() * W; const y = r() * H; g.beginPath(); g.moveTo(x, y); g.lineTo(x - 4, y + 15); g.stroke(); } }
    if (['valley', 'tide', 'ridge', 'rain', 'dawn', 'coast'].includes(scene)) { person(W * (0.25 + r() * 0.5), H * 0.94, H * (0.3 + r() * 0.14)); if (r() > 0.5) person(W * (0.25 + r() * 0.5), H * 0.9, H * 0.26); }
    return c.toDataURL('image/jpeg', 0.9);
  };
  // The page takes a still only from its own address: the painting is put there as the picture asks for it.
  const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  Object.defineProperty(HTMLImageElement.prototype, 'src', { ...src, set(v) { const k = /^\\/media\\/still\\/painted-(.+)$/.exec(v)?.[1]; src.set.call(this, k ? (done[k] ??= draw(paint[k])) : v); } });
  const f = window.fetch;
  window.fetch = (u, o = {}) => {
    if (String(u).includes('/api/board/stills') && o.method === 'POST') {
      const asks = JSON.parse(o.body || '{}').stills ?? [];
      return Promise.resolve(new Response(JSON.stringify({ stills: asks.map((x) => { const k = x?.of?.branch ?? x?.of?.asset; if (${late} && paint[k] && (asked[k] = (asked[k] ?? 0) + 1) < 3) return { status: 'pending' }; return paint[k] ? { status: 'ready', url: '/media/still/painted-' + k } : { status: 'none', why: 'no picture' }; }) }), { status: 200, headers: { 'content-type': 'application/json' } }));
    }
    return f(u, o);
  };
})();`;
