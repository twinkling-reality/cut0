// Made-up happenings and stories for the tests of the Story page (src/board/story-page.js), and a stand-in for the two
// reads and the acts on a story, in the form the page asks for: what is held here is what a person who changes a story
// gets back. `madeTrip` makes a trip as large as is wanted, of clips that are given to it.
import { Readable } from 'node:stream';

const DAY = 86400000;
const two = (n) => String(n).padStart(2, '0');
const iso = (t) => new Date(t).toISOString().slice(0, 19);

// Titles of a trip that is in no film: each { title, what, feels, good_for, words, back }.
const TOLD = [
  ['The ferry leaves without them', 'Two of them run down the pier with their bags and the ferry is already off the quay. They laugh about it.', 'hurried, then silly', 'a beginning in the middle of trouble', ['ferry', 'pier', 'running'], ['ferry']],
  ['The dog finds the ball', 'The dog digs under the boat and comes back with a ball nobody threw.', 'light, surprised', 'a small laugh between two heavy moments', ['dog', 'ball', 'boat'], ['dog', 'boat']],
  ['Bread from the neighbour', 'The neighbour hands a loaf over the fence and will not take money for it.', 'warm', 'a kindness that can be answered later', ['bread', 'fence', 'neighbour'], ['bread']],
  ['The boat will not start', 'Three try the motor one after another. Nothing. The oldest one sits down on the jetty.', 'hopeful, then tired', 'the place where it goes wrong', ['boat', 'motor', 'jetty'], ['boat']],
  ['Rain on the tin roof', 'Nobody speaks. The rain is loud and they all look up at once.', 'still', 'a breath before something big', ['rain', 'roof', 'inside'], ['rain']],
  ['Jump from the high rock', 'The youngest one counts to three four times and then jumps.', 'afraid, then proud', 'a peak', ['jump', 'rock', 'water'], []],
  ['A letter is read aloud', 'She reads the letter twice, the second time slower. Someone puts a hand on her back.', 'sad and close', 'what it is all about', ['letter', 'table', 'reading'], ['letter']],
  ['The motor starts', 'One pull and it runs. Everybody shouts at the same time.', 'relief, joy', 'the answer to the motor that failed', ['boat', 'motor', 'cheering'], ['boat']],
  ['Cards by candle light', 'The light is out in the whole street. They play cards and somebody cheats.', 'cosy', 'time that passes', ['cards', 'candle', 'night'], ['candle']],
  ['Lost on the hill', 'The path ends. Two point one way, one the other, and the map is upside down.', 'annoyed, then funny', 'the turn before the way home', ['map', 'hill', 'path'], []],
  ['Swimming at first light', 'One head in a flat grey lake, very far out, and then an arm that waves.', 'calm', 'a beginning without words', ['swimming', 'morning', 'lake'], []],
  ['The last box', 'They carry the last box to the car and the house behind them is empty.', 'heavy', 'an end', ['box', 'car', 'house'], ['house']],
];

const WHO = [{ key: 'p1', looks: 'the tall one in the green jumper', name: null }, { key: 'p2', looks: 'the one with the white plait', name: null }];

// `clips`: [{ asset, s }] there are to show; `count` happenings over `days` days, the days not alike in how much there is.
export function madeTrip(clips, { count = 250, days = 14, from = '2026-06-01', project = 'made', seen = () => 'watched', held = () => null } = {}) {
  const out = [];
  const first = Date.parse(`${from}T00:00:00Z`);
  const share = Array.from({ length: days }, (_, d) => 1 + ((d * 7) % 5) / 2);
  const all = share.reduce((a, b) => a + b, 0);
  let n = 0;
  for (let d = 0; d < days; d++) {
    const most = d === days - 1 ? count - out.length : Math.round((count * share[d]) / all);
    for (let i = 0; i < most; i++, n++) {
      const [title, what, feels, good, words, back] = TOLD[(n * 5 + d) % TOLD.length];
      const at = first + d * DAY + (7 * 60 + ((i + 1) * 14 * 60) / (most + 1)) * 60000;
      const many = 1 + ((n * 13) % 17);
      const own = Array.from({ length: many }, (_, k) => clips[(n * 3 + k) % clips.length]);
      const s = seen(n);
      const known = s !== 'not yet';
      out.push({
        id: `hp${n + 1}`, day: iso(at).slice(0, 10), from: iso(at), to: iso(at + many * 20000), place: null,
        clips: own.map((c, k) => ({ asset: c.asset, file: `CLIP_${n + 1}_${k + 1}.MOV`, s: c.s, what: known ? `${what.split('. ')[0]}, take ${k + 1}` : null, at_s: known ? c.s / 2 : null, words: known ? words : [], how: known ? 'wide, still' : null, wrong: known && k % 6 === 5 ? 'blurred' : null })),
        seen: s, title: known ? (n >= TOLD.length ? `${title}, ${n + 1}` : title) : null, what: known ? what : null, feels: known ? feels : null, good_for: known ? good : null,
        who: known ? WHO.filter((_, k) => n % (k + 2) === 0).map((w) => ({ ...w })) : [], comes_back: known ? back : [], best: { asset: own[0].asset, in_s: 0.2, out_s: Math.min(own[0].s, 2.2), why: 'what happens is seen whole in it' },
        by: { what: known ? 'agent' : null, name: known ? 'The trip film' : null, time: '2026-06-20T10:00:00Z' }, length_s: own.reduce((a, c) => a + c.s, 0), used: [], held: held(n),
      });
    }
  }
  return { project, happenings: out };
}

const TECH = {
  want: { id: 'want', name: 'A wish', what: 'Somebody says what they want. From then on we watch whether they get it.' },
  plant: { id: 'plant', name: 'Plant and pay-off', what: 'Something is shown early without a word, and comes back when it counts.' },
  contrast: { id: 'contrast', name: 'Contrast', what: 'Two moments of opposite mood side by side: each makes the other stronger.' },
};
// `lines`: [name, does, costs, [[happening, job, feel, why, technique, to, instead], ...]].
export const madeStory = (id, [name, does, costs, moments], more = {}) => ({
  id, name, does, costs, state: 'offered', from: null, by: { kind: 'agent', name: 'The trip film', time: '2026-06-20T11:00:00Z' },
  moments: moments.map(([happening, job, feel, why, technique, to, instead]) => ({ happening, job, feel, why: why ?? null, technique: TECH[technique] ?? null, to: to ?? null, instead: instead ?? [], take: null })), changed: null, ...more,
});

// The two reads and the acts, as one object: `route(path, q)` a read's answer or undefined, `act(op)` the stories after it.
export function standInStories({ happenings, stories = [], working = null, kept = [], down = [], before = {} }) {
  const st = { happenings: structuredClone(happenings), stories: structuredClone(stories), working, kept, down, before, said: [], met: [], steps: new Map(), n: 0 };
  const titleOf = (id) => st.happenings.find((x) => x.id === id)?.title ?? 'One that has no name yet';
  const need = (ok, fix) => { if (!ok) { const e = new Error(fix); e.fix = fix; throw e; } };
  const mine = (s) => {
    if (s.state === 'yours') return s;
    const was = st.stories.find((x) => x.state === 'yours' && x.from === s.id);
    if (was) return was;
    const y = { ...structuredClone(s), id: `swy${++st.n}`, state: 'yours', from: s.id, by: { kind: 'person', name: null, time: new Date().toISOString() }, changed: { what: [], heard: false } };
    st.stories.splice(st.stories.indexOf(s) + 1, 0, y);
    st.steps.set(y.id, []);
    return y;
  };
  // Which of them, where it stands in the story twice (`at`, counted from 0).
  const place = (y, happening, at) => { const i = y.moments[at]?.happening === happening ? at : y.moments.findIndex((m) => m.happening === happening); need(i >= 0, 'That is not in this story.'); return i; };
  const DO = {
    put(y, { happening, at }) { need(st.happenings.some((x) => x.id === happening), 'There is no such happening.'); need(!y.moments.some((m) => m.happening === happening), 'It is in this story already.'); y.moments.splice(at ?? y.moments.length, 0, { happening, job: null, feel: null, why: null, technique: null, to: null, instead: [], take: null }); return `${titleOf(happening)} put in`; },
    out(y, { happening, place: at }) { y.moments.splice(place(y, happening, at), 1); return `${titleOf(happening)} taken out`; },
    swap(y, { happening, for: other, place: at }) { const i = place(y, happening, at); const was = y.moments[i]; need(!y.moments.some((m) => m.happening === other), 'It is in this story already.'); y.moments[i] = { ...was, happening: other, why: null, take: null, instead: [happening, ...was.instead.filter((x) => x !== other)] }; for (const m of y.moments) if (m.to === happening) m.to = other; return `${titleOf(other)} in place of ${titleOf(happening)}`; },
    move(y, { happening, at, place: from }) { const [m] = y.moments.splice(place(y, happening, from), 1); y.moments.splice(at, 0, m); return `${titleOf(happening)} moved`; },
    set(y, { happening, do: _do, place: at, ...said }) { Object.assign(y.moments[place(y, happening, at)], said); return said.job ? `${titleOf(happening)}: ${said.job}` : `${titleOf(happening)} said otherwise`; },
    take(y, { happening, take, place: at }) { y.moments[place(y, happening, at)].take = take; return `Another clip of ${titleOf(happening)}`; },
  };
  const OPS = {
    story_change({ story, change }) {
      const s = st.stories.find((x) => x.id === story);
      need(s, 'There is no such story.');
      if (change.do === 'undo') {
        const steps = st.steps.get(s.id) ?? [];
        need(steps.length, 'There is nothing to take back.');
        const back = steps.pop();
        if (steps.length || !s.from) { s.moments = back.moments; s.changed = { what: back.what, heard: false }; return [s]; }
        st.stories.splice(st.stories.indexOf(s), 1);
        return [];
      }
      const y = mine(s);
      const before = { moments: structuredClone(y.moments), what: [...y.changed.what] };
      let said;
      try { said = DO[change.do](y, change); } catch (e) { if (y !== s && !y.changed.what.length) st.stories.splice(st.stories.indexOf(y), 1); throw e; }
      // One of theirs that was there from the start has none yet.
      if (!st.steps.has(y.id)) st.steps.set(y.id, []);
      st.steps.get(y.id).push(before);
      y.changed = { what: [...y.changed.what, said], heard: false };
      return [y];
    },
    story_begin({ happenings: list }) {
      const y = { id: `swy${++st.n}`, name: 'Yours', does: null, costs: null, state: 'yours', from: null, by: { kind: 'person', name: null, time: new Date().toISOString() }, moments: [], changed: { what: [], heard: false } };
      for (const id of list) DO.put(y, { happening: id });
      st.stories.push(y);
      st.steps.set(y.id, []);
      return [y];
    },
    // Words at a place: what an agent would hear, with the place.
    ask_agent({ text, story, happening }) { const s = st.stories.find((x) => x.id === story); if (s) (s.asks ??= []).push({ ask: `k${st.said.length}`, text, time: new Date().toISOString(), happening: happening ?? null, status: 'open', answers: [] }); return []; },
    // What happens, and who is in it, as the person puts it right.
    happening_say({ happening, title, what, asset }) { const x = st.happenings.find((y) => y.id === happening); need(x, 'There is no such happening.'); if (asset) { Object.assign(x.clips.find((c) => c.asset === asset), { what, by: 'person' }); return []; } if (title) x.title = title; if (what) x.what = what; return []; },
    happening_who({ person, name }) { const them = st.happenings.flatMap((x) => x.who).filter((w) => w.key === person); need(them.length, 'Nobody like that is in this film.'); for (const w of them) w.name = name; return []; },
    story_choose({ story }) {
      const s = st.stories.find((x) => x.id === story);
      need(s, 'There is no such story.');
      const was = s.chosen;
      for (const x of st.stories) delete x.chosen;
      if (!was) s.chosen = true;
      return [s];
    },
  };
  st.view = () => ({ stories: st.stories.map(({ chosen, ...s }) => ({ ...s, state: chosen && s.state !== 'yours' ? 'chosen' : s.state, chosen: !!chosen })), working: st.working, kept: st.kept, down: st.down });
  st.route = (p, q) => (p === '/api/board/craft/before' ? st.before[q?.get('technique')] ?? { known: false, compared: false, line: null } : p === '/api/board/story/happenings' ? { happenings: st.happenings, working: st.working } : p === '/api/board/story/stories' ? st.view() : undefined);
  st.act = (op) => { st.said.push(op); const ids = OPS[op.op](op).map((s) => s.id); return { stories: st.view().stories.filter((s) => ids.includes(s.id)) }; };
  return st;
}

// Puts the stand-in before a cut0 that runs in this process: its reads and its acts are answered here, all else by cut0
// itself. Returns what takes it away.
export function standBefore(Server, made) {
  const real = Server.prototype.emit;
  const asked = new Map();
  const send = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  const bodyOf = async (req) => { let text = ''; for await (const x of req) text += x; return text; };
  Server.prototype.emit = function emit(event, req, res, ...more) {
    if (event !== 'request') return real.call(this, event, req, res, ...more);
    const path = req.url.split('?')[0];
    // A clip cut0 is still making (true), or one that cannot be had (its status): `made.fails(path)` says so.
    const fails = made.fails?.(path);
    if (fails) { send(res, fails === true ? 503 : fails, {}); return true; }
    const read = req.method === 'GET' ? made.route(path, new URL(req.url, 'http://x').searchParams) : undefined;
    if (read !== undefined) { send(res, 200, read); return true; }
    // What was met of a technique.
    if (req.method === 'POST' && path === '/api/board/craft') { bodyOf(req).then((text) => { made.met.push(JSON.parse(text)); send(res, 200, { known: true }); }); return true; }
    if (req.method !== 'POST' || !/^\/api\/owner\/(begin|finish)$/.test(path)) return real.call(this, event, req, res, ...more);
    // What is not a story's goes to cut0 as it came.
    bodyOf(req).then((text) => {
      const body = JSON.parse(text);
      if (path.endsWith('begin') && (/^(story|happening)_/.test(body.ops?.[0]?.op ?? '') || body.ops?.[0]?.happening)) { const id = `made-${asked.size}`; asked.set(id, body.ops); return send(res, 200, { challenge: id, events: [] }); }
      if (path.endsWith('finish') && asked.has(body.challenge)) { try { return send(res, 201, made.act(asked.get(body.challenge)[0])); } catch (e) { return send(res, 409, { error: 'refused', line: e.fix ?? e.message }); } }
      const again = Object.assign(Readable.from([Buffer.from(text)]), { method: req.method, url: req.url, headers: req.headers, socket: req.socket });
      return real.call(this, event, again, res, ...more);
    });
    return true;
  };
  return () => { Server.prototype.emit = real; };
}
