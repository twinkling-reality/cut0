// A made-up film of ten parts with things waiting for the owner, for the next thing (test/next-*.test.mjs
// and the pictures of it). Every name and word is made up. The counts: 0, 1, 7 and 20
// waiting, answers of 80 letters, a question of 600, names on two lines, three agents asking at once,
// one of them stopped.
import { exact, prose, shapeFilmOf, NAMES } from './canvas-clean-real.mjs';

const HOUR = 3600e3;
// The made-up now the times are counted back from (a page on a made-up clock has its own).
let base = Date.now();
export const agoIso = (hours) => new Date(base - hours * HOUR).toISOString();
const by = { sound: { lane: 'lane-sound', role: 'sound', name: 'Sound', mark: null }, pacing: { lane: 'lane-pacing', role: 'pacing', name: 'Pacing', mark: null }, story: { lane: 'lane-story', role: 'story', name: 'Story', mark: null } };
const question = (id, who, hours, text, answers, context = null, more = {}) => ({ id, kind: 'decision', choice: id, question: text, context, by: by[who], time: agoIso(hours), status: 'open', ruling: null, options: answers.map((a, k) => ({ id: `${id}-${k + 1}`, label: a, status: 'open' })), ...more });
const post = (id, who, hours, title, detail, more = {}) => ({ id, project: 'film', lane: by[who].lane, by: by[who], time: agoIso(hours), kind: 'decision', title, body: null, media: [], made: { how: 'Cut by hand', basis: [], rough: false, silent: false }, detail, where: null, scene: null, supersedes: null, superseded_by: null, older: [], status: 'open', answers: [], comments: [], ...more });
const picture = (id, n, label) => ({ n, label, asset: `a${n}`, url: `/media/post/${id}/${n}`, poster: `/media/post/${id}/${n}/poster`, type: 'video/mp4', duration: 12, width: 1920, height: 1080, fps: 25, status: 'ready' });

export const LONG_QUESTION = prose(600, 'The harbour comes twice now, once before the ferry and once after it.');
const EIGHTY = [exact('Keep the boats first, and let the engines come in under them one after the other', 80), 'Start on the engines alone in the dark, and only then show who stands on the bow'];

// Each thing that can wait, put on the film: `put` on the story, the runs, the posts or the stream.
// In the order they are added, not the order they are offered.
export const THINGS = [
  (f) => f.on('p5', question('d1', 'sound', 5, 'Should the music start before the first boat is seen?', ['Yes, over the dark water', 'No, only once the engines stop'], prose(420, 'Both were tried.'))),
  (f) => f.hold('p3', 'b303', { held: 'Which song does the walk down end on?', held_by: by.pacing, held_time: agoIso(1), held_options: [{ id: 'o1', label: 'The slow one' }, { id: 'o2', label: 'The one from the ferry' }] }),
  (f) => f.on('p9', question('d2', 'story', 9, LONG_QUESTION, EIGHTY, prose(815, 'Where this comes from.'))),
  (f) => f.posts.push(post('p31', 'pacing', 3, 'Two ways into the market', { type: 'story', question: 'Which way into the market?', answer: 'pick', recommend: 'a', evidence: 'Both cut from the same take.', options: [{ id: 'a', label: 'Through the fish stalls', media: [0] }, { id: 'b', label: 'From above, then down', media: [1] }] }, { scene: 'p7', media: [picture('p31', 0, 'Stalls'), picture('p31', 1, 'Above')] })),
  (f) => f.runs.push({ run: 'run-9', mode: 'agent', project: 'film', scene: 'p8', request: 'Make the rain shorter', title: 'A shorter rain', status: 'planned', state: 'plan', needs: 'plan', by: { lane: 'run-9', role: null, name: 'Edit agent', mark: null }, time: agoIso(0.6) }),
  (f) => f.posts.push(post('p32', 'story', 7, 'The last line', { type: 'story', question: 'Is the last line spoken or written?', answer: 'yes-no', recommend: null, evidence: null }, { scene: 'p10', status: 'relayed', answers: [{ id: 910, time: agoIso(2), author: 'relayed', relayed_by: by.story.lane, by: by.story, yes: true, text: 'yes, spoken, by the driver' }] })),
  (f) => f.story.proposals.push({ id: 'sp1', action: 'rename', by: by.story, time: agoIso(4), status: 'open', scene: 'p2', name: 'The crossing', class: 'D', reasons: { reason: 'It is about the crossing, not the boat.' } }),
  // Past seven.
  (f) => f.story.unplaced.push(question('d3', 'story', 11, 'Does the film open in the dark or in daylight?', ['In the dark', 'In daylight'])),
  (f) => f.listens.push({ id: 'l1', status: 'waiting', project: 'film', lane: by.sound.lane, by: by.sound, url: 'https://video.example/rain', host: 'video.example', name: null, label: 'Rain on a tin roof', start_s: 0, seconds: 30, time: agoIso(0.05), expires: new Date(base + 8 * 60e3).toISOString(), line: 'made up', consent: 'cut0 plays video.example for 30 s in a small player window of its own, muted, keeps only numbers, and closes it after.' }),
  (f) => f.posts.push(post('p33', 'sound', 6, 'What the radio says', { type: 'story', question: 'What should the radio be saying on the drive?', answer: 'text', recommend: null, evidence: null }, { where: { section: NAMES[3] } })),
  ...['p1', 'p2', 'p4', 'p4', 'p6', 'p6', 'p7', 'p8', 'p10', 'p10'].map((at, k) => (f) => f.on(at, question(`d${k + 20}`, ['sound', 'pacing', 'story'][k % 3], 12 + k, ['Is this shot held long enough?', 'Does the picture need a sound of its own here?', 'Should the faces come before the place?'][k % 3], [['Yes', 'No, longer'], ['Yes, a quiet one', 'No'], ['Faces first', 'Place first', 'Both at once']][k % 3]))),
];

// The film with the first `n` of them waiting (or those a list names): the story, and what the
// stand-in daemon answers.
export function waitingFilm(n, now = Date.now()) {
  base = now;
  const story = shapeFilmOf(10);
  story.film.children.forEach((p, i) => { p.name = NAMES[i]; });
  story.unplaced = [];
  const f = {
    story, runs: [], posts: [], listens: [],
    part: (id) => story.film.children.find((p) => p.id === id),
    on(id, q) { f.part(id).choices.push(q); },
    hold(id, branch, held) { const o = f.part(id).choices[0].options.at(-1); Object.assign(o, { branch, state: 'done', time: held.held_time, ...held }); },
  };
  // The last version of a part, made by Story, lost a shot he keeps and changes the part as he locked it:
  // what the film's read says of it, and the read of what he keeps.
  f.breaks = (id, branch) => {
    const os = f.part(id).choices[0].options;
    Object.assign(os.at(-1), { branch, state: 'done', time: agoIso(13), by: by.story, verdict: null, status: 'open', keeps: { broken: [{ check: 'q7', what: 'The gull on the rail', text: 'it turns its head', state: 'gone', stood: { version: 'b402', shot: 2 } }], locked: [{ check: 'q8', scene: id, version: 'b402', version_label: os[0].label, changes: 3, removed: 1, added: 2 }] } });
    Object.assign(os[0], { branch: 'b402' });
    f.keeps = { kept_shots: [{ id: 'q7', scene: null, clip: 'a7', in_s: 2, out_s: 5, what: 'The gull on the rail', text: 'it turns its head', broken_in: [branch] }], locked_parts: [{ id: 'q8', scene: id, version: 'b402', version_label: os[0].label, changed_in: [branch] }] };
    f.answers['/api/board/keeps'] = f.keeps;
  };
  for (const put of Array.isArray(n) ? n.map((i) => THINGS[i]) : THINGS.slice(0, n)) put(f);
  const plan = (r) => ({ ...r, plan: { lines: ['Cut the second shower', 'End on the dry road'], versions: 1, estimate: 'It usually takes about 4 min.' } });
  f.answers = {
    '/api/board/state': { posts: f.posts, queue: f.posts.filter((p) => p.status !== 'answered') },
    '/api/board/runs': { runs: f.runs }, ...Object.fromEntries(f.runs.map((r) => [`/api/board/runs/${r.run}`, plan(r)])),
    ...Object.fromEntries(f.posts.map((p) => [`/api/board/post/${p.id}`, () => p])),
    waiting: { decisions: [], runs: [], scenes: [], held: [], listens: f.listens },
  };
  // What an answer does to it, as the daemon's next reads say it: what was answered waits no more.
  f.take = (ops) => {
    for (const o of ops) {
      const parts = [...story.film.children.flatMap((p) => p.choices), ...story.unplaced];
      const p = f.posts.find((x) => x.id === o.post);
      if (o.op === 'story_pick') { const c = parts.find((x) => x.id === o.choice); c.status = 'picked'; for (const x of c.options) x.status = x.id === o.option ? 'picked' : 'not picked'; }
      if (/^hold_/.test(o.op)) for (const c of parts) for (const x of c.options) if (x.branch === o.branch) { delete x.held; delete x.held_options; }
      if (o.op === 'run_go' || o.op === 'run_decline') f.runs.splice(f.runs.findIndex((r) => r.run === o.run), 1);
      if (o.op === 'scene_answer') story.proposals = story.proposals.filter((x) => x.id !== o.proposal);
      if (o.op === 'answer') { p.status = 'answered'; p.answers.push({ id: 990, time: new Date().toISOString(), author: 'owner', ...(o.option ? { option: o.option } : {}), ...(o.yes !== undefined ? { yes: o.yes } : {}), ...(o.text ? { text: o.text } : {}) }); }
      if (o.op === 'confirm') { const r = p.answers.find((x) => x.id === o.event); p.status = 'answered'; p.answers.push({ ...r, id: 991, author: 'owner', relayed_by: undefined, time: new Date().toISOString(), confirms: r.id }); }
      if (o.op === 'comment') p.comments.push({ id: 992, time: new Date().toISOString(), author: 'owner', text: o.text });
      if (o.op === 'listen_go') f.listens.splice(f.listens.findIndex((l) => l.id === o.listen), 1);
    }
    return null;
  };
  return f;
}
