// A made-up film of ten parts for the screen tests (test/canvas-clean-2.test.mjs and after): parts
// that play nothing, parts of scenes, versions with no reason, and questions with long backgrounds.
// Every word here is made up; no footage, no real names. Part 5 has one version by a named agent
// with a reason of 200 characters, and TITLE_60 is a title of 60.
import assert from 'node:assert/strict';

// Made-up words at exact lengths, always whole (a shot of them can be read cold). exact() is a
// sentence written to its length; prose() runs on from a start through POOL's words and ends on a
// whole word and a full stop at exactly n.
const POOL = 'The bus pulls out of the harbour before the light comes up and the town is still asleep. We drive north along the coast with the radio on and the windows down. At the ridge the road turns west and the valley opens below us, green and wet after the rain. Nobody says much on the way down. The lake is flat and grey and the jetty is empty except for one boat. Later the market fills the square with smoke and voices and we lose each other twice.';
export function exact(text, n) {
  assert.equal(text.length, n, `"${text}" is ${text.length} characters, not ${n}`);
  return text;
}
// Short closing sentences by length, 4 to 14 characters.
const ENDS = { 4: 'Yes.', 5: 'Rain.', 6: 'Quiet.', 7: 'No one.', 8: 'We wait.', 9: 'We go on.', 10: 'Then rain.', 11: 'It is late.', 12: 'We drive on.', 13: 'Nobody talks.', 14: 'The bus stops.' };
export function prose(n, start = '') {
  const pool = POOL.match(/[^.]+\./g).map((x) => x.trim());
  let s = start;
  // Whole sentences of POOL while at least 16 characters stay for the end.
  for (let k = 0, miss = 0; miss < pool.length; k++) {
    const t = pool[k % pool.length];
    if (s.length + (s ? 1 : 0) + t.length > n - 16) { miss++; continue; }
    s += (s ? ' ' : '') + t;
    miss = 0;
  }
  // Then short sentences, the last one closing it at exactly n.
  while (n - s.length > 15) s += `${s ? ' ' : ''}${ENDS[Math.min(14, n - s.length - 1 - 5)]}`;
  s += `${s ? ' ' : ''}${ENDS[n - s.length - (s ? 1 : 0)]}`;
  return exact(s, n);
}

// Part names from short to long: part 4's takes two lines.
export const NAMES = ['Dawns', 'Ferry', 'Valley', 'The long drive north to the hills', 'Harbour', 'Low tide', 'Market days', 'Rain on the road', 'Ridge at sundown', 'Slowly down the coast'];
assert.ok(NAMES[3].length > 30, 'part 4 has a long name');

// Which made-up picture (canvas-clean-made.mjs SHAPES) each still shows: 1 an upright inside bars,
// 2 a 3 by 4 inside bars, 0 a plain 16 by 9. Keyed by the asset or branch the still is asked for.
export const PICS = {};
const owner = { owner: true };
let assetN = 100;
function preview(id, pic, of = null) {
  const asset = `a${String(++assetN).padStart(16, '0')}`;
  PICS[of?.branch ?? asset] = pic;
  return { request: { project: 'film', recipe: 'range', of: of ?? { asset, in: '0', out: '8' } }, id: `pv-${id}`, status: 'not made', url: null };
}
const version = (id, { label, direction, state, current = false, held = null, pic = null, dur, status = 'open', by = owner, reasons = {} }) => ({
  id, label, direction, by, branch: id, parent: null, side: { branch: id }, duration_s: dur, steps: [], state, current, ...(held ? { held } : {}), status, reasons,
  preview: pic == null ? null : preview(id, pic, { branch: id }),
});
const leaf = (id, name, inS, d, pic) => ({ id, key: id, name, parent: null, depth: 2, film_in_s: inS, film_out_s: inS + d, duration_s: d, plays: { from: 'cut' },
  cut: { pieces: [{ kind: 'final-cut', sequence: 'a27e6b1d0c9f8a33', run: 'r1', in_s: 0, out_s: d, in: { item: 'i0', offset_s: 0 }, out: { item: `i${Math.round(d)}`, offset_s: 0 } }], duration_s: d, made: 'split' },
  choices: [], threads: [], working: [], suggested: [], children: [], notes: [], preview: preview(id, pic) });
const part = (i, o) => ({ id: `p${i}`, key: `p${i}`, name: NAMES[i - 1], parent: 'film', depth: 1, cut: null, choices: [], threads: [], working: [], suggested: [], children: [], notes: [], preview: null, ...o });
const versions = (pid, list, status = 'picked') => ({ id: `versions:${pid}`, kind: 'versions', question: null, context: null, status, ruling: null, options: list });
// Who asked and when, as the story read gives both on every choice (story.mjs decisionChoice).
const question = (id, q, answers, ctx) => ({ id, kind: 'decision', choice: id, question: q, context: ctx, by: { lane: 'lane-story', role: 'story', name: 'Story', mark: null }, time: new Date(Date.now() - 3 * 3600e3).toISOString(), status: 'open', ruling: null, options: answers.map((a, k) => ({ id: `${id}-${k + 1}`, label: a, status: 'open' })) });

// With six, part 6 has six other versions on its route (made up, to prove a long route clears).
const more = (six) => (six ? ['Jetty late', 'Jetty empty', 'One boat', 'Ropes only', 'Two boats'].map((l, k) => version(`v6-${k + 3}`, { label: l, direction: exact('The jetty from the water', 24), state: 'superseded', pic: k % 2 ? 1 : 0, dur: 50 })) : []);
// With ending, the last part plays a wide cut and has two versions: the one in the film and one not
// built (the owner comparing the original ending with the one an agent is making).
export function realFilm({ agent = true, six = false, ending = false } = {}) {
  let t = 0;
  const parts = [];
  // Part 1: plays nothing; five versions, one not built and held, four replaced with pictures.
  parts.push(part(1, { plays: { from: 'nothing' }, film_in_s: 0, film_out_s: 0, duration_s: 0, choices: [versions('p1', [
    version('v1-1', { label: 'Cold open', direction: 'Start on the empty harbour at night', state: 'not built', current: true, held: 'Waiting for the owner to pick the song', dur: 40 }),
    // Four replaced, all wide stills.
    version('v1-2', { label: 'Bus door', direction: 'Open on the bus doors closing', state: 'superseded', pic: 0, dur: 32 }),
    version('v1-3', { label: 'Map open', direction: 'Open on the map and the route drawn north', state: 'superseded', pic: 0, dur: 45 }),
    version('v1-4', { label: 'Sea before all', direction: 'Hold on the sea before any people', state: 'superseded', pic: 0, dur: 38 }),
    version('v1-5', { label: 'Big song', direction: 'Open on the song at full volume over the town', state: 'superseded', pic: 0, dur: 36 }),
  ])] }));
  // Parts 2 and 3: play scenes (3 and 2 inside), one version each, done and current.
  const scenes = (pid, n, len, pic) => Array.from({ length: n }, (_, k) => ({ ...leaf(`${pid}-${k + 1}`, `Scene ${k + 1}`, t + (len / n) * k, len / n, pic), parent: pid }));
  parts.push(part(2, { plays: { from: 'scenes' }, film_in_s: t, film_out_s: t + 120, duration_s: 120, children: scenes('p2', 3, 120, 1),
    choices: [versions('p2', [version('v2-1', { label: 'The ferry', direction: 'Cross on the morning ferry', state: 'done', current: true, dur: 120 })])] }));
  t += 120;
  parts.push(part(3, { plays: { from: 'scenes' }, film_in_s: t, film_out_s: t + 90, duration_s: 90, children: scenes('p3', 2, 90, 2),
    choices: [versions('p3', [version('v3-1', { label: 'Valley walk', direction: 'Walk down into the valley in the rain', state: 'done', current: true, dur: 90 })])] }));
  t += 90;
  // Part 4: plays a cut, one version, the long name, one suggested split.
  parts.push(part(4, { ...leaf('p4', NAMES[3], t, 60, 1), parent: 'film', depth: 1, name: NAMES[3], suggested: [{ at_s: 30, film_s: t + 30, op: { op: 'split', scene: 'p4', at_s: 30 } }],
    choices: [versions('p4', [version('v4-1', { label: 'The drive', direction: 'Drive north with the radio', state: 'done', current: true, dur: 60 })])] }));
  t += 60;
  // Part 5: plays a cut; two versions, one open and current, one replaced, both with pictures.
  const v5 = [
    version('v5-1', { label: 'Harbour light', direction: 'Boats tied up, nobody on the water', state: 'done', current: true, pic: 0, dur: 50 }),
    version('v5-2', { label: 'Harbour dark', direction: 'The harbour before sunrise, lamps on', state: 'superseded', pic: 1, dur: 55 }),
  ];
  if (agent) v5.push(version('v5-3', { label: 'Harbour noise', direction: 'Let the engines lead the picture', state: 'done', pic: 2, dur: 45,
    by: { lane: 'lane-pacing', role: 'pacing', name: 'Pacing', mark: { shape: 2, colour: 1 } }, reasons: { why: prose(200, 'The engines start before the boats are seen, so the sound pulls the viewer into the harbour and the cut lands on the first rope thrown, which makes the arrival feel earned rather than shown.') } }));
  parts.push(part(5, { ...leaf('p5', NAMES[4], t, 50, 0), parent: 'film', depth: 1, name: NAMES[4], choices: [versions('p5', v5, 'open')] }));
  t += 50;
  // Part 6: plays nothing; two versions, both not built, one held.
  parts.push(part(6, { plays: { from: 'nothing' }, film_in_s: t, film_out_s: t, duration_s: 0, choices: [versions('p6', [
    version('v6-1', { label: 'Jetty again', direction: 'Come back to the jetty at noon', state: 'not built', current: true, held: 'Pick the closing shot first', dur: 60 }),
    version('v6-2', { label: 'Jetty first', direction: 'The jetty before the market', state: 'not built', dur: 55 }),
    ...more(six),
  ])] }));
  // Parts 7 to 10: play nothing, one version planned and not built; open questions with long
  // backgrounds. (A part with only a question is not drawn: see shapeFilm's trailing parts.)
  const ctx = (n) => prose(n, 'Background to the question.');
  const planned = (n) => versions(`p${n}`, [version(`v${n}-1`, { label: 'Planned', direction: 'Not built yet', state: 'not built', dur: 30 })]);
  parts.push(part(7, { plays: { from: 'nothing' }, film_in_s: t, film_out_s: t, duration_s: 0,
    choices: [planned(7), question('q7-1', 'Should the market come before the rain, or should the rain break into the market?', ['Market first, then the rain comes', 'Rain first'], ctx(1600)),
      question('q7-2', 'Keep the long market shot?', ['Keep it', 'Cut it in half', 'Cut it'], ctx(300))],
    notes: [
      { id: 'n7-1', text: 'Less of the stalls, more faces', time: '2025-06-12T06:02:00Z', by: { relayed: true, lane: 'lane-story' } },
      { id: 'n7-2', text: 'The smoke shot is the best picture of the day; keep it whole if it fits the songs at all.', time: '2025-06-12T06:10:00Z', by: { relayed: true, lane: 'lane-story' } },
      { id: 'n7-3', text: prose(240, 'A long note.'), time: '2025-06-12T06:20:00Z', by: { relayed: true, lane: 'lane-story' } },
    ] }));
  parts.push(part(8, { plays: { from: 'nothing' }, film_in_s: t, film_out_s: t, duration_s: 0, choices: [planned(8), question('q8', 'Does the rain on the road need a song of its own here?', ['A slow song of its own, quieter than the market.', 'No'], ctx(450))] }));
  parts.push(part(9, { plays: { from: 'nothing' }, film_in_s: t, film_out_s: t, duration_s: 0, choices: [planned(9), question('q9', 'Walk the ridge at dusk or at first sun?', ['At dusk, with the sun going down behind the far hills and the valley dim below us.', 'At first light'], ctx(815))] }));
  if (ending) {
    // A second after the parts that play nothing, so the row keeps the read's order.
    t += 1;
    parts.push(part(10, { ...leaf('p10', NAMES[9], t, 64, 0), parent: 'film', depth: 1, name: NAMES[9], choices: [versions('p10', [
      version('v10-1', { label: exact('Original ending', 15), direction: exact('End on the coast road at dusk', 29), state: 'done', current: true, pic: 0, dur: 64 }),
      version('v10-2', { label: exact('New ending', 10), direction: exact('End on the whole crew waving', 28), state: 'not built', dur: 58,
        by: { lane: 'lane-film-01', role: 'film', name: 'Film', mark: { shape: 1, colour: 2 } }, reasons: { why: 'The waving is the only shot with everybody in the frame.' } }),
    ], 'open')] }));
    t += 64;
  } else parts.push(part(10, { plays: { from: 'nothing' }, film_in_s: t, film_out_s: t, duration_s: 0, choices: [planned(10), question('q10', 'End on the coast road or on the crew waving?', ['The coastal road', 'Waving.'], ctx(200))] }));
  const film = { id: 'film', key: 'film', name: null, parent: null, depth: 0, film_in_s: 0, film_out_s: t, duration_s: t, plays: { from: 'scenes' }, cut: null, choices: [], threads: [], working: [], suggested: [], notes: [], preview: null, children: parts };
  return { project: 'film', film, threads: [], proposals: [], earlier: [], working: [], unplaced: [], line: prose(68, '13 scenes in film order and 9 choices;') };
}
export const TITLE_60 = 'A made-up summer trip up the coast and back again by old bus';

// A film of six parts with many versions: one in the film in each part, one being built in parts 4
// and 5, one not built yet in parts 1, 2, 3 and 6, the rest replaced. The parts' pictures are wide,
// upright, near square, upright, near square and none (SHAPES 0, 4, 3, 1, 5). With trailing, four
// more parts with no version and no picture follow.
const SHAPE_VERSIONS = [
  // [label, what it does, why, state]
  [['Harbour wide', 'Open wide on the harbour', 'The whole place before any people.', 'done'],
    ['Night start', 'Start on the empty harbour at night with lamps', 'Waiting on which song the film opens with.', 'not built'],
    ['Bus door', 'Open on the bus doors', 'Too quick for a first shot; the eye needs time.', 'superseded'],
    ['Map open', 'The route drawn north on the map', 'Explained the trip before it began.', 'superseded'],
    ['Sea first', 'Hold on the sea before any people', 'Slow, and the sea comes back at the end anyway.', 'superseded'],
    ['Big song', 'The song at full volume over the town', 'Loud for an opening that should feel early and still.', 'superseded']],
  [['The ferry', 'Cross on the morning ferry', 'The crossing is the first time we are all together.', 'done'],
    ['Deck rain', 'Rain on the deck, nobody outside', 'Shows the weather turning before the valley does.', 'not built'],
    ['Wake only', 'Only the wake behind the boat', 'Too abstract; it read as a screensaver.', 'superseded'],
    ['Gangway', 'Feet on the gangway', 'Said leaving when the part is about arriving.', 'superseded']],
  [['Valley walk', 'Walk down into the valley in rain', 'The rain makes the green read as earned.', 'done'],
    ['Valley top', 'Stay on the ridge looking down', 'One still shot to breathe after the ferry.', 'not built'],
    ['Path close', 'Feet on the path', 'Lost the size of the valley.', 'superseded']],
  [['The drive', 'Drive north with the radio', 'The radio song carries the long stretch.', 'done'],
    ['Quiet drive', 'The same drive with no music under it', 'Testing whether the road sound alone holds it up for a minute.', 'building'],
    ['Dashboard', 'Hold on the dashboard', 'Nobody in frame for too long.', 'superseded']],
  [['Harbour light', 'Boats tied up, nobody on the water', 'Calm before the market.', 'done'],
    ['Harbour noise', 'Let the engines lead the picture', 'The engines pull the eye to the first rope thrown, so the arrival feels earned.', 'building'],
    ['Harbour dark', 'The harbour before sunrise', 'Too close to the opening part.', 'superseded']],
  [['Jetty noon', 'Back to the jetty at noon', 'Closes the loop the opening started.', 'done'],
    ['Jetty first', 'The jetty before the market', 'Would put the calm before the noise instead.', 'not built'],
    ['Jetty empty', 'The jetty with nobody on it', 'Pretty but says nothing new.', 'superseded']],
];
const SHAPE_PICS = [0, 4, 3, 1, 5, null];
const PARTS_SIX = ['Harbour at dawn', 'Ferry', 'Valley', 'The long drive north to the hills', 'Harbour', 'Jetty'];
export function shapeFilm({ trailing = false } = {}) {
  let t = 0;
  const parts = SHAPE_VERSIONS.map((list, i) => {
    const pid = `p${i + 1}`;
    const d = [30, 120, 90, 60, 50, 20][i];
    const vs = list.map(([label, direction, why, state], k) => {
      assert.ok(direction.length >= 12 && direction.length <= 49, `what it does ${direction.length}`);
      assert.ok(why.length >= 21 && why.length <= 81, `why ${why.length}`);
      const pic = state === 'superseded' ? (k % 2 ? 0 : 5) : null;
      return version(`v${i + 1}-${k + 1}`, { label, direction, state, current: k === 0, pic, dur: d, reasons: { why } });
    });
    const node = part(i + 1, { ...leaf(pid, PARTS_SIX[i], t, d, SHAPE_PICS[i] ?? 0), parent: 'film', depth: 1, name: PARTS_SIX[i], choices: [versions(pid, vs, i === 4 ? 'open' : 'picked')] });
    if (SHAPE_PICS[i] == null) node.preview = null;
    t += d;
    return node;
  });
  if (trailing) for (let i = 7; i <= 10; i++) parts.push(part(i, { name: NAMES[i - 1], plays: { from: 'nothing' }, film_in_s: t, film_out_s: t, duration_s: 0 }));
  const film = { id: 'film', key: 'film', name: null, parent: null, depth: 0, film_in_s: 0, film_out_s: t, duration_s: t, plays: { from: 'scenes' }, cut: null, choices: [], threads: [], working: [], suggested: [], notes: [], preview: null, children: parts };
  return { project: 'film', film, threads: [], proposals: [], earlier: [], working: [], unplaced: [], line: prose(68, '6 parts in film order and 22 versions;') };
}
// A film of n parts in the same shape, the six repeated with new ids (for the fit at 3 to 12 parts).
export function shapeFilmOf(n) {
  const base = shapeFilm().film.children;
  const parts = Array.from({ length: n }, (_, i) => {
    const s = JSON.stringify(base[i % 6]).replace(new RegExp(`\\bp${(i % 6) + 1}\\b`, 'g'), `p${i + 1}`).replace(new RegExp(`\\bv${(i % 6) + 1}-`, 'g'), `v${i + 1}-`).replace(/"pv-v/g, `"pv${i}-v`);
    const p = JSON.parse(s);
    p.film_in_s = i * 60; p.film_out_s = i * 60 + 50; p.duration_s = 50;
    for (const c of p.cut?.pieces ?? []) { c.in_s = 0; c.out_s = 50; }
    return p;
  });
  const story = shapeFilm();
  story.film = { ...story.film, film_out_s: n * 60, duration_s: n * 60, children: parts };
  return story;
}
