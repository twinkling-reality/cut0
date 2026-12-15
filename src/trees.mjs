// Minting trees. A lane that the lead, cut0 or a connector made is the head of a tree, and every lane
// minted under it, and under those in turn, live or revoked, is in its tree. A tree is charged as
// one at its head: one calls budget (door.mjs admit), one share of the activity log (activity.mjs),
// and, for a minter other than the lead, at most LANES_LIVE live lanes and MINTS_PER_HOUR mints in
// an hour (door.mjs mintToken).

// What the tokens say of trees, read once for each state of the tokens, until the next one expires.
const cache = new WeakMap();
export function treesOf(store) {
  const at = store.tokensAt?.() ?? null;
  const hit = cache.get(store);
  if (hit && at !== null && hit.at === at && Date.now() < hit.until) return hit.trees;
  const tokens = store.tokens();
  const now = Date.now();
  // A lane's minter is the one that minted its first token; its newest token holds its budget.
  const minter = new Map();
  const newest = new Map();
  for (const t of tokens) {
    if (!minter.has(t.lane)) minter.set(t.lane, t.by);
    newest.set(t.lane, t);
  }
  // The lanes a lane was minted under, its minter first, up to its head.
  const aboves = new Map();
  function above(lane) {
    if (aboves.has(lane)) return aboves.get(lane);
    const out = [];
    for (let l = lane; out.length < minter.size && minter.get(l) !== 'lead' && minter.has(minter.get(l));) out.push(l = minter.get(l));
    aboves.set(lane, out);
    return out;
  }
  const headOf = (lane) => above(lane).at(-1) ?? lane;
  const expired = (t) => t.expires && Date.parse(t.expires) <= now;
  const live = new Set(tokens.filter((t) => !t.revoked && !expired(t)).map((t) => t.lane));
  const until = tokens.reduce((u, t) => (!t.revoked && t.expires && !expired(t) ? Math.min(u, Date.parse(t.expires)) : u), Infinity);
  // When each lane's tokens were last revoked or set to expire.
  const ended = new Map();
  for (const t of tokens) {
    const e = t.revoked ? t.revokedAt : t.expires;
    if (e && !(ended.get(t.lane) >= e)) ended.set(t.lane, e);
  }
  const trees = {
    headOf,
    // The budget a lane's newest token holds, or null for a lane with no token (a connector's).
    budgetOf: (lane) => newest.get(lane)?.budget ?? null,
    // Whether a lane has tokens, every one of them revoked or expired.
    revoked: (lane) => newest.has(lane) && !live.has(lane),
    // When a revoked lane's last token was revoked or expired, or null for a lane that is not.
    revokedAt: (lane) => (newest.has(lane) && !live.has(lane) ? ended.get(lane) ?? null : null),
    // The lanes minted under a lane, and under those in turn, live or revoked.
    under: (lane) => [...minter.keys()].filter((l) => above(l).includes(lane)),
    // The live lanes of a tree, its head left out.
    liveUnder: (head) => [...live].filter((l) => l !== head && headOf(l) === head).length,
    // The tokens minted in a tree since a time by its own lanes (not by the lead or cut0).
    mintsSince: (head, since) => tokens.filter((t) => minter.has(t.by) && headOf(t.by) === head && Date.parse(t.time) >= since).length,
  };
  cache.set(store, { at, until, trees });
  return trees;
}
