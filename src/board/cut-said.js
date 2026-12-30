// What the Film page writes of a cut (cut.js): the time something is said at, and what takes a like off, here and of a clip shown in a
// chat (shown.js).

// A time to the hundredth that is of the shot, or the part, that began at `from`: rounded up it could be of the next one,
// and cut short it could be of the one before.
export const stamp = (t, from = 0) => (Math.max(Math.floor(t * 100 + 1e-6), Math.ceil(from * 100 - 1e-6)) / 100).toFixed(2);

// A shot can be liked more than once, in the chat and here, or in two cuts: one press takes all of it off. text: what is written down
// where it is another thing they said that is taken back.
export function unlike(project, kept, text = 'Not liked any more.') {
  const said = [...new Set(kept.flatMap((k) => k.said ?? []))];
  return [...kept.filter((k) => !said.includes(k.id)).map((k) => ({ op: 'keep', project, let_go: k.id })),
    ...(said.length ? [{ op: 'precedent', project, kind: 'reversal', scope: 'item', supersedes: said, text }] : [])];
}
