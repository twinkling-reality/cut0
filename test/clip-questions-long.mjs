// A made-up film as large as a real one, for what cut0 asks the person about it: 3,500 clips in about 1,000 happenings, 2,500 lines of
// small talk of which a third is not sure, some hundred laughs, moments of which a model wrote something to know first that says nothing,
// people passing by, a part of it in the cut, and six things a friend who edits it would really ask (the plants). Nothing in it is anyone's.
import { DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { seenMoving } from './clip-questions-made.mjs';
import { clipId, madeClip } from './moments-made.mjs';

export const LONG = Object.freeze({ clips: 3500, lines: 2500, laughs: 420, moments: 500 });
const SMALL = ['we are', 'a date', 'i feel great', 'oh my god', 'what is that', 'come on guys', 'yes i know', 'look at this', 'no no no', 'that is so good', 'are you ready', 'i do not know what this is', 'where are we going now', 'it is so nice here today', 'okay let us go', 'can you take a picture of me', 'wait what did you say to me', 'i think this is the best day', 'you look so happy right now', 'this one is mine and that is yours'];
// Of something, and still of no weight where they are said.
const TALK = ['the ferry leaves from the other harbour', 'my charger is in the blue rucksack', 'they sell pancakes behind the museum', 'the ticket machine swallowed my coins', 'somebody parked a tractor by the chapel', 'the landlord wants the deposit in cash'];
const FILLER = ['the splashing is a playful gesture', 'they are friends', 'it is a friendly gesture', 'the wave is a greeting', 'they are having fun together', 'he is joking', 'the group is on a trip', 'people take pictures of beautiful places', 'it is cold in winter', 'the thumbs up means that all is good', 'she is excited about the food', 'they are playing around', 'the laughter is because of the joke', 'the man is trying to be funny', 'the dance is a celebration', 'it is a sign of affection', 'they know each other well', 'he was surprised by the water', 'the context of the conversation', 'the water is very cold'];
const LOOKS = ['tourist with a camera', 'woman walking past', 'waiter in an apron', 'man in the background', 'cyclist in yellow', 'onlooker with an umbrella', 'girl with a balloon', 'man with a beard', 'woman in a raincoat', 'boy on a scooter'];
const UNCLEAR = [{ alike: 0.3, over_db: 18 }, { alike: 0.6, over_db: 3 }, { alike: 0.9, over_db: 2 }]; const CLEAR = { alike: 1, over_db: 20 };
const LONG_S = 11;
const at = (h, i) => new Date(Date.UTC(2024, 0, 1, 6) + h * 4.5 * 3600e3 + i * 150e3).toISOString().replace('.000', '');
const turn = (what, know_first, more = {}) => ({ before: { from_s: 1, to_s: 4, what: 'somebody stands there' }, turn: { from_s: 4, to_s: 5, at_s: 4.5, at_by: 'measured', what }, after: { from_s: 5, to_s: 8, what: 'the others look at it' }, who: ['somebody'], reaction: null, kind: null, know_first, said: [], heard: false, ...more });

// { version: the one that is to stand in the film, plants: { what it is -> its clip }, cut: its clips, people: clip -> who is in it }
export function madeLong(store, project, size = LONG) {
  let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }; const pick = (l) => l[Math.floor(rnd() * l.length)];
  store.createProject(DAEMON, { id: project, title: 'A Long Year' }); const looker = agentActor('looker', { tool: 'test' }); const first = 10000; const plants = {}; const who = []; const cut = []; let [h, i, left] = [0, 0, 3];
  const planted = {
    300: { name: 'line before a laugh', said: [[2, 'speaker-1', 'the goose stole his passport again', UNCLEAR[0]]], heard: [[5.2, 7.6, 'laughter', 0.95]], people: 5 },
    900: { name: 'line that turns it', said: [[2, 'speaker-1', 'the landlady cancelled the wedding boat', UNCLEAR[0]]], moment: turn('the woman drops her glass and stares', null, { kind: 'trouble', reaction: 'everybody goes silent', cause: { from_s: 2, to_s: 4.4, by: 'words' }, heard: true, said: [[2, 4.4]] }) },
    1500: { name: 'an earlier event', moment: turn('he puts the wet shoe on his head', 'he lost a bet about the shoe the day before', { kind: 'joke', reaction: 'the others laugh' }) },
    2100: { name: 'a rule of a game', moment: turn('everybody drops to the floor', 'whoever stands last when the whistle blows has to carry the rucksacks', { kind: 'joke', reaction: 'one man is left standing' }) },
    2700: { name: 'a laugh at nothing', heard: [[5, 8, 'laughter', 0.95]], people: 6, moving: true },
  };
  for (const x of ['line before a laugh', 'a laugh at nothing']) for (const [n, p] of Object.entries(planted)) if (p.name === x) cut.push(Number(n));
  store.atomic(() => {
    for (let n = 0; n < size.clips; n++) {
      if (!left) { h += 1; i = 0; left = 1 + Math.floor(rnd() * 6); } left -= 1; const mine = planted[n]; let made;
      if (mine) { made = { said: [], ...mine }; } else {
        const talks = rnd() < size.lines / size.clips / 1.25; const laughs = rnd() < size.laughs / size.clips; const said = [];
        if (talks) { said.push([1.5, `speaker-${1 + (n % 2)}`, rnd() < 0.12 ? pick(TALK) : pick(SMALL), rnd() < 0.33 ? pick(UNCLEAR) : CLEAR]); if (rnd() < 0.25) said.push([8, 'speaker-1', pick(SMALL), rnd() < 0.33 ? pick(UNCLEAR) : CLEAR]); }
        made = { said, heard: laughs ? [[4.5, 5.5 + rnd() * 2, 'laughter', 0.5 + rnd() * 0.45]] : [], people: Math.floor(rnd() * 5), moving: rnd() < 0.3, moment: rnd() < size.moments / size.clips ? turn(pick(['she splashes him', 'he waves at them', 'she turns round and smiles', 'he jumps into the water', 'the dog runs away']), rnd() < 0.5 ? pick(FILLER) : null, { kind: pick(['joke', 'joke', 'tender', 'wonder', 'trouble', null]) }) : null };
        if (n % 90 === 5) cut.push(n);
      }
      const id = madeClip(store, project, { n: first + n, at: at(h, i++), long: LONG_S + ((n * 137) % 1100) / 100, noise: 0.25 + ((n * 61) % 97) / 97, said: made.said, heard: made.heard ?? [], people: made.people ?? 2 }); if (mine) plants[mine.name] = id;
      if (made.moment || made.moving) seenMoving(store, project, id, [[0, LONG_S]], made.moment ? [made.moment] : []);
      // The one who is there again and again, a few who are now and then, and those who pass by.
      if (n % 100 === 40) who.push(['p1', 'woman in a red beret', id]); else if (n % 35 === 9) { const k = Math.floor(rnd() * LOOKS.length); who.push([`p${k + 2}`, LOOKS[k], id]); }
    }
    for (const [key, looks, id] of who) { if (who.find((x) => x[0] === key)[2] === id) store.addHappeningAct(looker, project, { act: 'person', key, looks, clips: [id] }); store.addRangeFact(looker, project, { asset: id, from_s: 0, to_s: 11, kind: 'shot_description', label: `The ${looks} stands there`, value: { happening: 'hp0123456789', raw: `${key.toUpperCase()} stands there`, who: [key], at_s: 4 } }); }
  });
  plants['who is always there'] = who.find((x) => x[0] === 'p1')[2];
  const version = store.addBranch(agentActor('editor', { tool: 'test' }), project, { scene: 'All', label: 'All v1', why: 'Made up', ranges: cut.filter((n) => n < size.clips).map((n) => ({ asset: clipId(first + n), in: '1', out: '8' })) }).id;
  return { version, plants, cut: cut.map((n) => clipId(first + n)), people: new Map(who.map(([k, , id]) => [id, k])) };
}
// Something happens to the film, as it does all the time: a clip is measured again.
export const listen = (store, project, asset) => store.observe(store.startRun(extractorActor('music', 'made', '1'), project, { asset }), [{ name: 'music.tempo', about: { asset }, value: { bpm: 100, confidence: 0.5 } }]);
