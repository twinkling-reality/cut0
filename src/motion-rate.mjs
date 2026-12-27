// How much a picture changes from the one before (motion.ydif) depends on how many there are in a second: the same movement
// filmed at 120 changes a quarter as much from one to the next as at 30. What to take each change times, so that it says
// what it would at 30 a second. Footage of 30 or fewer stays as it was measured.
const RATE = 30;
export function at30(times) {
  let long = 0; let steps = 0; let before = NaN;
  for (const t of times ?? []) {
    if (t > before && t - before < 0.2) { long += t - before; steps++; }
    before = Number(t);
  }
  // What a file calls 30 is 29.97, and its times are rounded: only what is clearly faster is another rate.
  const share = steps ? (long / steps) * RATE : 1;
  return share < 0.9 ? 1 / share : 1;
}
