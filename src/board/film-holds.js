// What Review holds of a film right now, for the Film page, which it is reached from: how many places its checks found,
// or null where Review has nothing in it.
export async function filmHolds({ api, project }) {
  const { reviewHolds } = await import('./review.js');
  const all = await reviewHolds({ api, project });
  return all.length ? { checks: all.find((x) => x.key === 'checks')?.count ?? 0 } : null;
}
