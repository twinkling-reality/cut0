// Made-up evenings in which somebody says something and then it comes otherwise, and others that only sound like it: what the search for
// set-up and pay-off (src/pairs.mjs) is measured on. Each case is a happening of its own. pair: the stretch the pay-off is in,
// [clip, second], and the kind of what was said, or null where nothing should be put together.
//
// LEARNT is what the first rules were made on, with SECOND beside it. Those of pairs-others.mjs were written without sight of the rules.
import { madeClip } from './moments-made.mjs';

const say = (from, text, who = 'speaker-1') => [from, who, text];
const jolt = (t, high = 14) => [t, high]; const laugh = (a, b = a + 2) => [a, b, 'laughter', 0.85]; const scream = (a, b = a + 1.5) => [a, b, 'screaming', 0.8];

export const LEARNT = [
  { name: 'they jump on two', pair: ['count', 0, 7.1], clips: [{ people: 8, said: [say(1, 'bend on two, jump on three'), say(6, 'one@6 two@7 three@8')], bursts: [jolt(7.1)], heard: [laugh(9)] }] },
  { name: 'the count is in the next clip', pair: ['count', 1, 3.1], clips: [{ said: [say(2, 'Okay everybody claps on three.')] }, { said: [say(2, 'one@2 two@3 three@4')], bursts: [jolt(3.1)] }] },
  { name: 'he touches it', pair: ['warning', 0, 6], clips: [{ said: [say(1, "Don't touch that, it is hot.")], bursts: [jolt(6)], heard: [scream(6)] }] },
  { name: 'watch this', pair: ['boast', 0, 5], clips: [{ said: [say(2, 'Watch this!')], bursts: [jolt(5)], seen: ['he steps on the bench and falls off it', 5] }] },
  { name: 'how hard can it be', pair: ['boast', 1, 4], clips: [{ said: [say(6, 'How hard can it be?')] }, { seen: ['the canoe turns and tips over', 4] }] },
  { name: 'never swim', pair: ['never', 2, 3], clips: [{ said: [say(3, 'I will never swim in there.')] }, { seen: ['they sit on the grass', 3] }, { seen: ['she swims out to the raft', 3] }] },
  { name: 'a bet', pair: ['bet', 0, 9], clips: [{ said: [say(2, "I bet you can't reach the raft.")], bursts: [jolt(9)], seen: ['he jumps for the raft and falls into the water', 9] }] },
  { name: 'not cold', pair: ['claim', 0, 7], clips: [{ said: [say(2, "It's not cold at all.")], bursts: [jolt(7)], heard: [scream(7)] }] },
  { name: 'cold after all', pair: ['claim', 1, 2], clips: [{ said: [say(2, 'It is not that cold.')] }, { said: [say(2, 'Oh this is so cold.', 'speaker-2')] }] },
  { name: 'the tent', pair: ['plan', 1, 6], clips: [{ said: [say(1, "We're going to put the tent up before dinner.")] }, { seen: ['they cannot get the tent up and it folds over them', 6] }] },
  { name: 'what could go wrong', pair: ['boast', 0, 8], clips: [{ said: [say(3, 'What could possibly go wrong?'), say(9, 'Oh no!', 'speaker-2')], bursts: [jolt(8)], heard: [laugh(9.5)] }] },
  { name: 'I never fall', pair: ['boast', 0, 7], clips: [{ said: [say(2, 'I never fall.')], seen: ['she slips on the rock and falls', 7] }] },
  { name: 'nobody goes in', pair: ['warning', 1, 5], clips: [{ said: [say(1, 'Nobody swims before lunch.')] }, { seen: ['two of them swim across the bay', 5] }] },
  { name: 'will it hold', pair: ['question', 0, 8], clips: [{ said: [say(2, 'Will it hold?')], seen: ['the rope breaks and he lands on his back', 8] }] },

  { name: 'the rule is kept', pair: null, clips: [{ people: 8, said: [say(1, 'jump on three'), say(6, 'one@6 two@7 three@8')], bursts: [jolt(8.2)], heard: [laugh(9)] }] },
  { name: 'on two occasions', pair: null, clips: [{ said: [say(1, 'We came here on two occasions.'), say(5, 'one@5 two@6')], bursts: [jolt(5.4)], heard: [laugh(6)] }] },
  { name: 'do you not love it', pair: null, clips: [{ said: [say(1, "Don't you love it?")], bursts: [jolt(5)], heard: [laugh(5.5)] }] },
  { name: 'a laugh alone', pair: null, clips: [{ said: [say(1, 'Watch this.')], heard: [laugh(5)] }] },
  { name: 'a jolt alone', pair: null, clips: [{ said: [say(1, 'Be careful.')], bursts: [jolt(6)] }] },
  { name: 'take it easy', pair: null, clips: [{ said: [say(1, 'Take it easy.')], seen: ['he falls off the chair', 6] }] },
  { name: 'never seen', pair: null, clips: [{ said: [say(1, 'I have never seen anybody swim there.')] }, { seen: ['he swims in the pool', 5] }] },
  { name: 'never forget', pair: null, clips: [{ said: [say(1, 'I will never forget this.')] }, { seen: ['they swim in the bay', 5] }] },
  { name: 'it was before', pair: null, clips: [{ said: [say(8, 'How hard can it be?')], seen: ['he falls off the board', 2] }] },
  { name: 'a guess', pair: null, clips: [{ said: [say(1, "I bet it's four o'clock.")], bursts: [jolt(4)] }] },
  { name: 'nothing of it', pair: null, clips: [{ said: [say(1, 'I will never swim in there.')] }, { seen: ['they sit by the lake and eat', 5] }] },
  { name: 'watch this film', pair: null, clips: [{ said: [say(1, 'We should watch this film tonight.')], bursts: [jolt(6)], heard: [laugh(6)] }] },
  { name: 'another thing went wrong', pair: null, clips: [{ said: [say(1, "We're going to eat at seven.")] }, { seen: ['the kite crashes into a tree', 5] }] },
  { name: 'asked and not said', pair: null, clips: [{ said: [say(1, 'It is not cold.')] }, { said: [say(1, 'Is it cold?', 'speaker-2')] }] },
  { name: 'counting things', pair: null, clips: [{ said: [say(1, 'one@1 two@2 three@3 four@4 five@5')], bursts: [jolt(2.2)] }] },
  { name: 'do not worry', pair: null, clips: [{ said: [say(1, "Don't worry.")], bursts: [jolt(5)], heard: [scream(5)] }] },
  { name: 'trusted with the keys', pair: null, clips: [{ said: [say(1, 'They would not trust me with the keys.')], bursts: [jolt(5)], heard: [laugh(5.5)] }] },
  { name: 'easy to find', pair: null, clips: [{ said: [say(1, 'It is easy to find the shop.')], bursts: [jolt(5)], heard: [laugh(5.5)] }] },
  { name: 'much later', pair: null, clips: [{ long: 200, said: [say(1, 'Be careful.')], bursts: [jolt(180)], heard: [scream(180)] }] },
  { name: 'rain falls', pair: null, clips: [{ said: [say(1, 'It will hold.')], seen: ['rain falls on the tent', 6] }] },
];

export const SECOND = [
  { name: 'stamp on five', pair: ['count', 0, 9.1], clips: [{ said: [say(1, 'clap on four and stamp on five'), say(6, 'one@6 two@7 three@8 four@9 five@10')], bursts: [jolt(9.1)] }] },
  { name: 'we run on go', pair: ['count', 0, 7.2], clips: [{ said: [say(1, 'We all run on go.'), say(6, 'ready@6 steady@7 go@8.4')], bursts: [jolt(7.2)] }] },
  { name: 'the glass', pair: ['warning', 0, 6], clips: [{ said: [say(1, 'Careful with the glass.')], seen: ['she drops the glass on the floor', 6] }] },
  { name: 'the step', pair: ['warning', 0, 4], clips: [{ said: [say(1, 'Mind the step.')], bursts: [jolt(4)], heard: [[3.5, 5, 'gasp', 0.7]] }] },
  { name: 'hold my drink', pair: ['boast', 0, 8], clips: [{ said: [say(2, 'Hold my drink.')], seen: ['he slips off the log', 8] }] },
  { name: 'piece of cake', pair: ['boast', 1, 5], clips: [{ said: [say(7, 'Piece of cake.')] }, { seen: ['the raft flips over with both of them', 5] }] },
  { name: 'not going to dance', pair: ['never', 1, 4], clips: [{ said: [say(1, "I'm not going to dance tonight.")] }, { seen: ['he dances on the table', 4] }] },
  { name: 'hit the can', pair: ['bet', 0, 7], clips: [{ said: [say(2, "Bet you can't hit the can."), say(7.6, 'Ow!', 'speaker-2')], bursts: [jolt(7)], heard: [laugh(8)] }] },
  { name: 'perfectly safe', pair: ['claim', 0, 9], clips: [{ said: [say(2, "It's perfectly safe.")], seen: ['the branch breaks and he lands on his back', 9] }] },
  { name: 'it will not rain', pair: ['claim', 1, 2], clips: [{ said: [say(2, "It won't rain today.")] }, { said: [say(2, 'It is raining again.', 'speaker-2')] }] },
  { name: 'the biggest fire', pair: ['plan', 1, 5], clips: [{ said: [say(2, "Let's build the biggest fire ever.")] }, { seen: ['they cannot light the fire', 5] }] },
  { name: 'is it deep', pair: ['question', 0, 6], clips: [{ said: [say(2, 'Is it deep?')], seen: ['he stumbles and falls in', 6] }] },
  { name: 'the cake', pair: ['warning', 1, 4], clips: [{ said: [say(2, 'No one touches the cake.')] }, { seen: ['the boy sticks a finger in the cake', 4] }] },
  { name: 'who loses', pair: ['bet', 1, 6], clips: [{ said: [say(2, 'Whoever loses has to jump in the lake.')] }, { seen: ['she jumps into the lake in her clothes', 6] }] },

  { name: 'kept on five', pair: null, clips: [{ said: [say(1, 'stamp on five'), say(6, 'one@6 two@7 three@8 four@9 five@10')], bursts: [jolt(10.2)], heard: [laugh(11)] }] },
  { name: 'on one side', pair: null, clips: [{ said: [say(1, 'There is a house on one side.')], bursts: [jolt(4)], heard: [laugh(4.5)] }] },
  { name: 'careful and a laugh', pair: null, clips: [{ said: [say(1, 'Careful.')], heard: [laugh(6)] }] },
  { name: 'never mind', pair: null, clips: [{ said: [say(1, 'Never mind.')], bursts: [jolt(4)], heard: [scream(4)] }] },
  { name: 'never thank you enough', pair: null, clips: [{ said: [say(1, 'We can never thank you enough.')], seen: ['she drops her bag', 6] }] },
  { name: 'deep fried', pair: null, clips: [{ said: [say(1, 'Is it deep fried?')], bursts: [jolt(5)], heard: [laugh(5.5)] }] },
  { name: 'she is tired', pair: null, clips: [{ said: [say(1, 'I bet she is tired.')], bursts: [jolt(5)] }] },
  { name: 'safe travels', pair: null, clips: [{ said: [say(1, 'Safe travels everybody.')], bursts: [jolt(5)], heard: [laugh(5.5)] }] },
  { name: 'not long', pair: null, clips: [{ said: [say(1, 'It will not take long.')], seen: ['he spills his tea', 7] }] },
  { name: 'she told me', pair: null, clips: [{ said: [say(1, 'She told me do not be late.')], bursts: [jolt(6)], heard: [laugh(6.5)] }] },
  { name: 'hold my hand', pair: null, clips: [{ said: [say(1, 'Hold my hand.')], bursts: [jolt(5)], heard: [laugh(5.5)] }] },
  { name: 'real cake', pair: null, clips: [{ said: [say(1, 'I would like a piece of cake please.')], bursts: [jolt(6)], heard: [laugh(6.5)] }] },
  { name: 'the ferry', pair: null, clips: [{ said: [say(1, 'We are not going to make the ferry.')] }, { seen: ['a ferry leaves the pier', 5] }] },
  { name: 'let us go', pair: null, clips: [{ said: [say(1, "Let's go.")] }, { seen: ['he falls over the rope', 6] }] },
  { name: 'tuesday', pair: null, clips: [{ said: [say(1, 'I can do Tuesday.')], bursts: [jolt(5)], heard: [laugh(5.5)] }] },
  { name: 'new year', pair: null, clips: [{ said: [say(1, 'three@1 two@2 one@3 happy new year')], bursts: [jolt(2.4)], heard: [[4, 6, 'cheering', 0.9]] }] },
  { name: 'how far', pair: null, clips: [{ said: [say(1, 'It is not far.')] }, { said: [say(1, 'How far is it?', 'speaker-2')] }] },
  { name: 'the milk', pair: null, clips: [{ said: [say(1, "Don't forget the milk.")], bursts: [jolt(5)], heard: [laugh(5.5)] }] },
  { name: 'the island', pair: null, clips: [{ said: [say(1, 'Can you see the island?')], bursts: [jolt(5)], heard: [scream(5)] }] },
  { name: 'dinner is over', pair: null, clips: [{ said: [say(1, 'That was a lovely dinner.')], seen: ['he drops a plate', 6], bursts: [jolt(6)], heard: [laugh(6.5)] }] },
];

// All cases of a set in a film: [{ ...case, ids: [the clips] }]. Four hours lie between two of them, and three minutes between two clips.
export function madeCases(store, project, cases, { first = 1 } = {}) {
  let n = first;
  return cases.map((c, i) => ({ ...c, ids: c.clips.map((x, k) => madeClip(store, project, { n: n++, at: new Date(Date.UTC(2024, 0, 1) + i * 4 * 3600e3 + k * 180e3).toISOString().replace('.000Z', '+00:00'), ...x })) }));
}
// What came back held against what was put there: { hits, missed, wrong }. A pair is right that has the kind and the pay-off within 1.5 s;
// each other one is wrong, also a second one of a case that has a right one.
export function heldAgainst(cases, pairs) {
  const of = new Map(cases.flatMap((c) => c.ids.map((id) => [id, c]))); const hits = new Set(); const wrong = [];
  for (const p of pairs) {
    const c = of.get(p.set_up.asset); const [kind, clip, at] = c?.pair ?? [];
    const right = c?.pair && p.kind === kind && p.pay_off.asset === c.ids[clip] && at >= p.pay_off.from_s - 1.5 && at <= p.pay_off.to_s + 1.5;
    if (right && !hits.has(c.name)) hits.add(c.name); else wrong.push(`${c?.name}: ${p.kind}, ${p.pay_off.asset} ${p.pay_off.from_s}-${p.pay_off.to_s}`);
  }
  return { planted: cases.filter((c) => c.pair).length, hits: [...hits], missed: cases.filter((c) => c.pair && !hits.has(c.name)).map((c) => c.name), wrong };
}
